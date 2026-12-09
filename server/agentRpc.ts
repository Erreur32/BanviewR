import {
  AGENT_MESSAGE_MAX,
  type AgentReply,
  agentBlocklistMethods,
  agentCall,
  agentConfigChanges,
  agentConfigMethods,
  agentLogMethods,
  agentMethods,
  agentWrites,
  parseJson,
} from '../shared/agents.ts';
import type { AgentBlocklists } from './agentBlocklists.ts';
import { AppError } from './appError.ts';
import type { Fail2banConnector, FirewallDump } from './connectors/connector.ts';
import { packDump } from './firewallDump.ts';

// A change the central asked, for this machine's log: the trace on the agent's side
export type AgentWriteLog = { method: string; params: readonly unknown[]; ok: boolean; error?: string };

type Options = {
  // AGENT_WRITE=true on this machine: changes are served, otherwise refused before fail2ban is asked
  write: boolean;
  // AGENT_CONFIG=true or read on this machine: fail2ban's files and jail settings are served
  config?: boolean;
  // AGENT_CONFIG=read: read only, the config changes refused even with AGENT_WRITE
  configWrite?: boolean;
  // AGENT_BLOCKLISTS=true on this machine: the central's blocklists are loaded into its firewall
  blocklists?: AgentBlocklists | null;
  // AGENT_LOGS=true on this machine: fail2ban's log is served
  logs?: boolean;
  // AGENT_AUTO_UPDATE=true on a binary agent that may write its folder: replaces it by that release
  selfUpdate?: ((version: string) => Promise<{ from: string; to: string }>) | null;
  onWrite?: (entry: AgentWriteLog) => void;
};

type Served = Record<string, (...args: unknown[]) => Promise<unknown>>;

// Agent side: the reply as sent. One too large for the central would make it close the link, and
// every call in flight with it: the central gets an error for that call instead.
export function replyText(reply: AgentReply) {
  const text = JSON.stringify(reply);
  if (Buffer.byteLength(text) < AGENT_MESSAGE_MAX) return text;
  return JSON.stringify({
    type: 'reply',
    id: reply.id,
    ok: false,
    code: 'UNAVAILABLE',
    error: 'Answer too large for the link to the central',
  } satisfies AgentReply);
}

// Agent side: one call from the central, answered by the local connector. Only the methods of
// agentMethods exist here, anything else is not a call. null: nothing to answer.
export async function answerCall(
  connector: Fail2banConnector,
  data: unknown,
  { write, config = false, configWrite = config, blocklists = null, logs = false, selfUpdate = null, onWrite }: Options,
): Promise<AgentReply | null> {
  const call = agentCall.safeParse(parseJson(data));
  if (!call.success) return null;
  const { id, method } = call.data;
  const params = agentMethods[method].params.safeParse(call.data.params);
  if (!params.success) return { type: 'reply', id, ok: false, code: 'VALIDATION', error: 'Invalid parameters' };
  const isWrite = agentWrites.includes(method);
  const isBlocklist = agentBlocklistMethods.includes(method);
  const isUpdate = method === 'selfUpdate';
  const trace = (ok: boolean, error?: string) => {
    // Each chunk of a list arriving is not worth a line: its load is
    if (!(isWrite || isUpdate) || (ok && method === 'blocklistStage')) return;
    // A config file's content or a list would fill the log: its length says enough
    const shown = params.data.map((p) => {
      if (typeof p === 'string' && p.length > 200) return `<${p.length} chars>`;
      return Array.isArray(p) && p.length > 10 ? `<${p.length} entries>` : p;
    });
    onWrite?.({ method, params: shown, ok, error });
  };
  if (agentConfigMethods.includes(method) && !config) {
    trace(false, 'AGENT_CONFIG is off');
    return { type: 'reply', id, ok: false, code: 'FORBIDDEN', error: 'AGENT_CONFIG is off on the agent' };
  }
  if (agentConfigChanges.includes(method) && !configWrite) {
    trace(false, 'AGENT_CONFIG is read');
    return { type: 'reply', id, ok: false, code: 'FORBIDDEN', error: 'AGENT_CONFIG is read-only on the agent' };
  }
  if (agentLogMethods.includes(method) && !logs) {
    return { type: 'reply', id, ok: false, code: 'FORBIDDEN', error: 'AGENT_LOGS is off on the agent' };
  }
  if (isBlocklist && !blocklists) {
    trace(false, 'AGENT_BLOCKLISTS is off');
    return { type: 'reply', id, ok: false, code: 'FORBIDDEN', error: 'AGENT_BLOCKLISTS is off on the agent' };
  }
  if (isUpdate && !selfUpdate) {
    trace(false, 'AGENT_AUTO_UPDATE is off');
    return { type: 'reply', id, ok: false, code: 'FORBIDDEN', error: 'AGENT_AUTO_UPDATE is off on the agent' };
  }
  if (isWrite && !write) {
    trace(false, 'AGENT_WRITE is off');
    return { type: 'reply', id, ok: false, code: 'FORBIDDEN', error: 'Read-only agent: AGENT_WRITE is off' };
  }
  try {
    let served = connector as unknown as Served;
    if (isBlocklist) served = blocklists as unknown as Served;
    else if (isUpdate) served = { selfUpdate } as unknown as Served;
    const raw = await served[method]?.(...params.data);
    const value = method === 'firewall' ? await packDump(raw as FirewallDump) : raw;
    trace(true);
    // A change answers nothing: null, as JSON drops an undefined value and the central wants one
    return { type: 'reply', id, ok: true, value: value ?? null };
  } catch (err) {
    trace(false, err instanceof Error ? err.message : 'Agent error');
    // Same rule as the HTTP error handler: unexpected errors stay in this machine's log
    if (err instanceof AppError)
      return { type: 'reply', id, ok: false, code: err.code, error: err.message.slice(0, 500) };
    return { type: 'reply', id, ok: false, code: 'INTERNAL', error: 'Agent error' };
  }
}

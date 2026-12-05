import { type AgentReply, agentCall, agentMethods, agentWrites, parseJson } from '../shared/agents.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import { AppError } from './errors.ts';

// A change the central asked, for this machine's log: the trace on the agent's side
export type AgentWriteLog = { method: string; params: readonly unknown[]; ok: boolean; error?: string };

type Options = {
  // AGENT_WRITE=true on this machine: changes are served, otherwise refused before fail2ban is asked
  write: boolean;
  onWrite?: (entry: AgentWriteLog) => void;
};

// Agent side: one call from the central, answered by the local connector. Only the methods of
// agentMethods exist here, anything else is not a call. null: nothing to answer.
export async function answerCall(
  connector: Fail2banConnector,
  data: unknown,
  { write, onWrite }: Options,
): Promise<AgentReply | null> {
  const call = agentCall.safeParse(parseJson(data));
  if (!call.success) return null;
  const { id, method } = call.data;
  const params = agentMethods[method].params.safeParse(call.data.params);
  if (!params.success) return { type: 'reply', id, ok: false, code: 'VALIDATION', error: 'Invalid parameters' };
  const isWrite = agentWrites.includes(method);
  const trace = (ok: boolean, error?: string) => {
    if (isWrite) onWrite?.({ method, params: params.data, ok, error });
  };
  if (isWrite && !write) {
    trace(false, 'AGENT_WRITE is off');
    return { type: 'reply', id, ok: false, code: 'FORBIDDEN', error: 'Read-only agent: AGENT_WRITE is off' };
  }
  try {
    const run = connector[method] as (...args: unknown[]) => Promise<unknown>;
    const value = await run(...params.data);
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

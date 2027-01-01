import type { cloudflareTargets } from './db/schema.ts';
import { AppError } from './errors.ts';
import { formatRange, ipRange } from './ipRange.ts';

// The few calls BanviewR makes to Cloudflare, for an IP list or for IP Access Rules.
// https://developers.cloudflare.com/waf/tools/lists/lists-api/

const API = 'https://api.cloudflare.com/client/v4';
const TIMEOUT_MS = 15_000;
// A list change runs in the background at Cloudflare: one at a time per account
const POLL_MS = 1000;
const POLLS = 45;
const LIST_PAGE = 500;
const LIST_CHUNK = 1000;
const RULES_PAGE = 100;
const MAX_PAGES = 600;
// Access rules go one by one: kept well under 1,200 calls per five minutes, the rest next minute
const RULES_PER_ROUND = 100;
// Free to Business plans, over all the lists of an account
export const CLOUDFLARE_MAX = 10_000;

export type Target = Pick<
  typeof cloudflareTargets.$inferSelect,
  'method' | 'scope' | 'scopeId' | 'token' | 'listId' | 'tag'
>;
export type RemoteItem = { id: string; entry: string; ours: boolean };
export type Change = { entry: string; comment: string };

// Too many calls on the account, whoever made them: nothing is broken, the next try must come later
export class CloudflareBusy extends AppError {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super('RATE_LIMITED', 'Cloudflare: too many requests on this account, try again in a few minutes');
    this.retryAfterMs = retryAfterMs;
  }
}

type Envelope = {
  success?: boolean;
  result?: unknown;
  errors?: { code?: number; message?: string }[];
  result_info?: { cursors?: { after?: string }; total_pages?: number };
};
// Cloudflare already blocks, or allows, this address with a rule someone else made
const DUPLICATE = 'duplicate_of_existing';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(token: string, method: string, path: string, body?: unknown): Promise<Envelope> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'BanviewR' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
  } catch (err) {
    const timeout = err instanceof Error && err.name === 'TimeoutError';
    throw new AppError('UNAVAILABLE', timeout ? 'Cloudflare: timeout' : 'Cloudflare: unreachable');
  }
  const answer = (await res.json().catch(() => null)) as Envelope | null;
  if (res.ok && answer?.success) return answer;
  if (res.status === 429) throw new CloudflareBusy((Number(res.headers.get('retry-after')) || 0) * 1000);
  // Cloudflare's own words (they never repeat the token), or the status
  const said = (answer?.errors ?? [])
    .map((e) => `${e.message ?? ''} (${e.code ?? '?'})`.trim())
    .join(', ')
    .slice(0, 300);
  throw new AppError('UNAVAILABLE', ['Cloudflare: HTTP', res.status, said].filter(Boolean).join(' '));
}

type ListInfo = { id: string; name: string; kind: string; num_items?: number };
// Ids are encoded where they enter a path: whatever they hold, the call stays on that path
const listsPath = (accountId: string) => `/accounts/${encodeURIComponent(accountId)}/rules/lists`;
const readLists = async (token: string, accountId: string) =>
  ((await call(token, 'GET', listsPath(accountId))).result ?? []) as ListInfo[];

// The account's list of that name, made when there is none: its id
export async function ensureList(token: string, accountId: string, name: string) {
  const found = (await readLists(token, accountId)).find((l) => l.name === name);
  if (found && found.kind !== 'ip') throw new AppError('CONFLICT', `Cloudflare: the list ${name} is not an IP list`);
  if (found) return found.id;
  const body = { kind: 'ip', name, description: 'Bans sent by BanviewR' };
  return ((await call(token, 'POST', listsPath(accountId), body)).result as ListInfo).id;
}

// An address as BanviewR writes it, whatever form Cloudflare gives it back in
const normal = (text: string) => {
  const range = ipRange(text);
  return range ? formatRange(range) : text;
};
const isOurs = (target: Target, comment: string | undefined) =>
  comment === target.tag || (comment?.startsWith(`${target.tag} `) ?? false);

export type CloudflareClient = {
  items(): Promise<RemoteItem[]>;
  // How many blocks BanviewR may hold there, given what else is in the account
  capacity(items: RemoteItem[]): Promise<number>;
  // Both do what they can in one round, and answer what was done
  add(changes: Change[]): Promise<string[]>;
  remove(items: RemoteItem[]): Promise<string[]>;
  // Whether Cloudflare can block this entry
  takes(entry: string): boolean;
};

function listClient(target: Target): CloudflareClient {
  const base = listsPath(target.scopeId);
  const path = `${base}/${encodeURIComponent(target.listId ?? '')}/items`;
  // Waits for the change to be done: the next one would be refused before that
  const change = async (method: 'POST' | 'DELETE', body: unknown) => {
    const { operation_id: id } = (await call(target.token, method, path, body)).result as { operation_id: string };
    for (let i = 0; i < POLLS; i++) {
      const answer = await call(target.token, 'GET', `${base}/bulk_operations/${encodeURIComponent(id)}`);
      const { status, error } = answer.result as { status: string; error?: string };
      if (status === 'completed') return;
      if (status === 'failed')
        throw new AppError('UNAVAILABLE', `Cloudflare: ${(error ?? 'change failed').slice(0, 300)}`);
      await sleep(POLL_MS);
    }
    throw new AppError('UNAVAILABLE', 'Cloudflare: the list change is still running');
  };
  const inChunks = async <T>(all: T[], run: (part: T[]) => Promise<void>) => {
    for (let at = 0; at < all.length; at += LIST_CHUNK) await run(all.slice(at, at + LIST_CHUNK));
  };
  return {
    async items() {
      const items: RemoteItem[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const query = new URLSearchParams({ per_page: String(LIST_PAGE), ...(cursor && { cursor }) });
        const answer = await call(target.token, 'GET', `${path}?${query}`);
        for (const item of (answer.result ?? []) as { id: string; ip: string; comment?: string }[]) {
          items.push({ id: item.id, entry: normal(item.ip), ours: isOurs(target, item.comment) });
        }
        cursor = answer.result_info?.cursors?.after;
        if (!cursor) return items;
      }
      throw new AppError('UNAVAILABLE', 'Cloudflare: the list is too long to read');
    },
    async capacity(items) {
      const others = (await readLists(target.token, target.scopeId)).filter((l) => l.id !== target.listId);
      const elsewhere = others.reduce((sum, l) => sum + (l.num_items ?? 0), 0);
      return Math.max(0, CLOUDFLARE_MAX - elsewhere - items.filter((i) => !i.ours).length);
    },
    async add(changes) {
      await inChunks(changes, (part) =>
        change(
          'POST',
          part.map((c) => ({ ip: c.entry, comment: c.comment })),
        ),
      );
      return changes.map((c) => c.entry);
    },
    async remove(items) {
      await inChunks(items, (part) => change('DELETE', { items: part.map(({ id }) => ({ id })) }));
      return items.map((i) => i.entry);
    },
    takes(entry) {
      const range = ipRange(entry);
      return range !== null && range.bits >= (range.version === 4 ? 8 : 12);
    },
  };
}

function ruleConfiguration(entry: string) {
  if (entry.includes('/')) return { target: 'ip_range', value: entry };
  return { target: entry.includes(':') ? 'ip6' : 'ip', value: entry };
}

function rulesClient(target: Target): CloudflareClient {
  const path = `/${target.scope === 'zone' ? 'zones' : 'accounts'}/${encodeURIComponent(target.scopeId)}/firewall/access_rules/rules`;
  return {
    async items() {
      const items: RemoteItem[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const query = `?per_page=${RULES_PAGE}&page=${page}&notes=${encodeURIComponent(target.tag)}`;
        const answer = await call(target.token, 'GET', `${path}${query}`);
        const rules = (answer.result ?? []) as {
          id: string;
          mode: string;
          notes?: string;
          configuration: { value: string };
        }[];
        for (const rule of rules) {
          items.push({
            id: rule.id,
            entry: normal(rule.configuration.value),
            ours: rule.mode === 'block' && isOurs(target, rule.notes),
          });
        }
        if (rules.length === 0 || page >= (answer.result_info?.total_pages ?? 1)) return items;
      }
      throw new AppError('UNAVAILABLE', 'Cloudflare: too many rules to read');
    },
    capacity: async () => CLOUDFLARE_MAX,
    async add(changes) {
      const done: string[] = [];
      for (const { entry, comment } of changes.slice(0, RULES_PER_ROUND)) {
        try {
          await call(target.token, 'POST', path, {
            mode: 'block',
            configuration: ruleConfiguration(entry),
            notes: comment,
          });
          done.push(entry);
        } catch (err) {
          if (!(err instanceof Error && err.message.includes(DUPLICATE))) throw err;
        }
      }
      return done;
    },
    async remove(items) {
      const done = items.slice(0, RULES_PER_ROUND);
      for (const { id } of done) await call(target.token, 'DELETE', `${path}/${encodeURIComponent(id)}`);
      return done.map((i) => i.entry);
    },
    takes(entry) {
      const range = ipRange(entry);
      if (!range) return false;
      return (range.version === 4 ? [16, 24, 32] : [32, 48, 64, 128]).includes(range.bits);
    },
  };
}

export const cloudflareClient = (target: Target) =>
  target.method === 'list' ? listClient(target) : rulesClient(target);

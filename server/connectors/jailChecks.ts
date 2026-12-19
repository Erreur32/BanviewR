import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { JailCheck, JailChecks, StaleConfig } from '../../shared/jailChecks.ts';
import { parseFilterTest } from './jailConfig.ts';

// Each running jail's own input (its files, or the journal through its journalmatch), last lines
// only, put through its filter with fail2ban-regex. Read here, where fail2ban runs: counts go out.

// Per file, from its end: a few thousand lines of a busy log
const TAIL_BYTES = 256 * 1024;
// A jail on hundreds of files (one per site): the most recently written ones say enough
const MAX_FILES = 20;
const MAX_LINES = 5000;
// Lines that read like a failure, whatever the program: below this many, an unmatched log is quiet
const FAILURE = /\b(?:fail(?:ed|ure)?|invalid|denied|refused|unauthori[sz]ed|illegal|not allowed)\b/i;
const BLIND_MIN = 5;
// Left by the package manager when a config file changed here was not replaced
const PACKAGED = ['.dpkg-dist', '.dpkg-new', '.ucf-dist', '.rpmnew'] as const;
const CONFIG_DIRS = ['', 'filter.d', 'jail.d', 'action.d', 'fail2ban.d'] as const;

export type JailCheckDeps = {
  // fail2ban-client on the instance socket: its trimmed answer
  command: (args: string[]) => Promise<string>;
  confPath: string;
  // The jail's filter as its config names it (sshd, sshd[mode=aggressive]), undefined when none
  filterOf: (jail: string) => string | undefined;
  // fail2ban-regex's report for these lines through that filter
  regex: (filter: string, lines: string) => Promise<string>;
  // journalctl's output for these arguments; throws when there is no journal to read here
  journal: (args: string[]) => Promise<string>;
};

// "|- Journal matches:\t_SYSTEMD_UNIT=ssh.service + _COMM=sshd": journalctl takes the same syntax,
// FIELD=value terms and + between groups. Anything else is not passed to it.
export function journalArgs(status: string): string[] | null {
  const match = status.match(/Journal matches:[ \t]*(.*)/)?.[1]?.trim();
  if (match === undefined) return null;
  const terms = match.split(/\s+/).filter(Boolean);
  if (!terms.every((t) => t === '+' || /^[A-Z0-9_]+=[^\s=]+$/.test(t))) return null;
  // A + first or last, or two in a row, is not a journalctl expression
  if (terms[0] === '+' || terms.at(-1) === '+' || terms.some((t, i) => t === '+' && terms[i + 1] === '+')) return null;
  return terms;
}

export const fileList = (status: string) =>
  (status.match(/File list:[ \t]*(.*)/)?.[1] ?? '').split(/\s+/).filter((f) => f.startsWith('/'));

// The end of a file, from its first whole line
export async function tail(file: string, bytes = TAIL_BYTES): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    const text = buffer.toString('utf8');
    return start === 0 ? text : text.slice(text.indexOf('\n') + 1);
  } finally {
    await handle.close();
  }
}

const lastLines = (text: string, count: number) => text.split('\n').filter(Boolean).slice(-count);

// Newest first, the ones that cannot be read kept apart
async function readFiles(files: string[]): Promise<{ lines: string[]; read: number; missing: string | null }> {
  const found = await Promise.all(
    files.map((file) =>
      stat(file).then(
        (s) => ({ file, at: s.mtimeMs }),
        () => null,
      ),
    ),
  );
  const present = found.filter((f): f is { file: string; at: number } => f !== null);
  const missing = files.find((f) => !present.some((p) => p.file === f)) ?? null;
  const chosen = present.sort((a, b) => b.at - a.at).slice(0, MAX_FILES);
  const share = Math.max(1, Math.floor(MAX_LINES / Math.max(1, chosen.length)));
  const lines: string[] = [];
  let read = 0;
  for (const { file } of chosen) {
    try {
      lines.push(...lastLines(await tail(file), share));
      read++;
    } catch {
      // Unreadable (rights): said below when nothing at all could be read
    }
  }
  return { lines, read, missing: read === 0 ? (missing ?? files[0] ?? null) : null };
}

// The base name of a filter given with options: sshd[mode=aggressive] is sshd
const filterName = (filter: string) => filter.replace(/\[.*$/, '').trim();

export function classify(
  base: Omit<JailCheck, 'state' | 'hint' | 'detail' | 'matched' | 'failures'>,
  sample: string[],
  matched: number,
  filter: string,
  stale: StaleConfig[],
): JailCheck {
  const failures = sample.filter((l) => FAILURE.test(l)).length;
  const blind = matched === 0 && failures >= BLIND_MIN;
  let hint: JailCheck['hint'] = null;
  const name = filterName(filter);
  if (blind && name === 'sshd' && sample.some((l) => l.includes('sshd-session'))) hint = 'sshdSession';
  else if (stale.some((s) => s.file === `filter.d/${name}.conf`)) hint = 'staleFilter';
  let state: JailCheck['state'] = 'quiet';
  if (matched > 0) state = 'ok';
  else if (blind) state = 'blind';
  return { ...base, state, matched, failures, hint, detail: null };
}

// Config files the package manager updated next to the one kept (changed here, so not replaced)
export async function staleConfigs(confPath: string): Promise<StaleConfig[]> {
  const stale: StaleConfig[] = [];
  for (const dir of CONFIG_DIRS) {
    const names = await readdir(join(confPath, dir)).catch(() => [] as string[]);
    for (const name of names) {
      const suffix = PACKAGED.find((s) => name.endsWith(s));
      if (!suffix) continue;
      const kept = name.slice(0, -suffix.length);
      if (!names.includes(kept)) continue;
      stale.push({ file: dir ? `${dir}/${kept}` : kept, packaged: dir ? `${dir}/${name}` : name, used: false });
    }
  }
  return stale.sort((a, b) => a.file.localeCompare(b.file));
}

// Nothing read or matched yet
const blank = (jail: string) => ({ jail, files: 0, lines: 0, matched: 0, failures: 0, hint: null, detail: null });

async function checkJail(deps: JailCheckDeps, jail: string, stale: StaleConfig[]): Promise<JailCheck> {
  const status = await deps.command(['status', jail]);
  const files = fileList(status);
  const match = journalArgs(status);
  const filter = deps.filterOf(jail);
  const empty = blank(jail);
  if (!filter) return { ...empty, source: 'none', state: 'quiet' };

  let sample: string[];
  let source: JailCheck['source'];
  let read = 0;
  if (files.length > 0) {
    source = 'file';
    const got = await readFiles(files);
    if (got.read === 0) return { ...empty, source, state: 'noSource', detail: got.missing };
    sample = got.lines;
    read = got.read;
  } else if (match) {
    source = 'journal';
    try {
      sample = lastLines(await deps.journal(match), MAX_LINES);
    } catch (err) {
      const detail = err instanceof Error ? err.message.slice(0, 300) : 'journalctl failed';
      return { ...empty, source, state: 'unknown', detail };
    }
  } else {
    return { ...empty, source: 'none', state: 'unknown' };
  }

  const base = { jail, source, files: read, lines: sample.length };
  if (sample.length === 0) return { ...empty, ...base, state: 'quiet' };
  const { matched, error } = parseFilterTest(filter, await deps.regex(filter, `${sample.join('\n')}\n`));
  if (error) return { ...empty, ...base, state: 'filterError', detail: error.trim() };
  return classify(base, sample, matched, filter, stale);
}

export async function runJailChecks(deps: JailCheckDeps, jails: string[]): Promise<JailChecks> {
  // A filter some running jail reads is the stale file that matters
  const filters = new Set(
    jails.flatMap((jail) => {
      const filter = deps.filterOf(jail);
      return filter ? [`filter.d/${filterName(filter)}.conf`] : [];
    }),
  );
  const stale = (await staleConfigs(deps.confPath)).map((s) => ({ ...s, used: filters.has(s.file) }));
  const checks: JailCheck[] = [];
  // One at a time: fail2ban-regex takes a second or two per jail, the machine keeps working
  for (const jail of jails) {
    checks.push(
      await checkJail(deps, jail, stale).catch(
        (err: unknown): JailCheck => ({
          ...blank(jail),
          state: 'unknown',
          source: 'none',
          detail: err instanceof Error ? err.message.slice(0, 300) : 'Not readable',
        }),
      ),
    );
  }
  return { jails: checks, stale };
}

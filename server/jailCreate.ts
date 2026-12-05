import type { JailCreate, JailSourceChange } from '../shared/fail2ban.ts';
import { audited, type Caller } from './audit.ts';
import type { Fail2banConnector } from './connectors/connector.ts';
import { OVERRIDES_FILE, setIniKeys } from './connectors/jailConfig.ts';
import type { Db } from './db/index.ts';
import { AppError } from './errors.ts';
import { callerLabel } from './jailOps.ts';
import { notifyAction } from './notifications.ts';

const HEADER = '# Created with BanviewR. Change it on the Config page, or set it aside there.\n\n';
// fail2ban reads an indented line as the next line of the value above
const INDENT = ' '.repeat('failregex = '.length);

// One failregex per line, as typed
export function filterFile(failregex: string) {
  const lines = failregex
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const joined = lines.join(`\n${INDENT}`);
  return `${HEADER}[Definition]\nfailregex = ${joined}\nignoreregex =\n`;
}

export function jailFile(jail: JailCreate) {
  const lines = [
    `[${jail.name}]`,
    'enabled = true',
    `filter = ${jail.filter ?? jail.name}`,
    `logpath = ${jail.logpath}`,
    ...(jail.port ? [`port = ${jail.port}`] : []),
    ...(['maxretry', 'findtime', 'bantime'] as const)
      .filter((key) => jail[key] !== undefined)
      .map((key) => `${key} = ${jail[key]}`),
  ];
  return `${HEADER}${lines.join('\n')}\n`;
}

// A filter.d file of that name, .conf or .local
const hasFile = (files: { dir: string; name: string }[], dir: string, name: string) =>
  files.some((f) => f.dir === dir && (f.name === `${name}.conf` || f.name === `${name}.local`));

// Each file goes through the config editor's path: checked, fail2ban's config test, reload, put back on
// failure. A jail fail2ban does not start (a log file missing, a filter that matches no date) leaves
// nothing behind: its files are set aside.
export async function createJail(db: Db, caller: Caller, host: Fail2banConnector, hostId: number, jail: JailCreate) {
  const [running, configs, { files }] = await Promise.all([host.listJails(), host.jailConfigs(), host.configFiles()]);
  const { name } = jail;
  if (running.some((j) => j.name === name) || configs.some((c) => c.name === name) || hasFile(files, 'jail.d', name)) {
    throw new AppError('CONFLICT', `A jail named ${name} exists already`);
  }
  if (jail.failregex && hasFile(files, 'filter.d', name)) {
    throw new AppError('CONFLICT', `A filter named ${name} exists already: choose it instead`);
  }
  if (jail.filter && !hasFile(files, 'filter.d', jail.filter)) {
    throw new AppError('NOT_FOUND', `No filter named ${jail.filter} in filter.d`);
  }
  const by = callerLabel(caller);
  const file = `${name}.local`;
  const detail = jail.filter ? `filter ${jail.filter}` : 'new filter';
  await audited(db, caller, { action: 'jail.create', hostId, target: name, detail }, async () => {
    if (jail.failregex) await host.writeConfigFile('filter.d', file, filterFile(jail.failregex), by);
    let written = false;
    try {
      await host.writeConfigFile('jail.d', file, jailFile(jail), by);
      written = true;
      if (!(await host.listJails()).some((j) => j.name === name)) {
        throw new AppError('VALIDATION', 'fail2ban did not start the jail: its log (Log page) says why');
      }
    } catch (err) {
      if (written) await host.writeConfigFile('jail.d', file, null, by).catch(() => {});
      if (jail.failregex) await host.writeConfigFile('filter.d', file, null, by).catch(() => {});
      throw err;
    }
  });
  notifyAction(db, caller, { hostId, action: 'created jail', target: name, jail: null });
}

// Filter, log path or ports of a jail, in BanviewR's drop-in: the same path as the config editor,
// so fail2ban's test and the reload decide, and a refused change puts the file back
export async function changeJailSource(
  db: Db,
  caller: Caller,
  host: Fail2banConnector,
  hostId: number,
  jail: string,
  change: JailSourceChange,
) {
  const [configs, { files }] = await Promise.all([host.jailConfigs(), host.configFiles()]);
  if (!configs.some((c) => c.name === jail)) throw new AppError('NOT_FOUND', `No jail named ${jail} in the config`);
  if (change.filter && !hasFile(files, 'filter.d', change.filter)) {
    throw new AppError('NOT_FOUND', `No filter named ${change.filter} in filter.d`);
  }
  const exists = files.some((f) => f.dir === 'jail.d' && f.name === OVERRIDES_FILE);
  const current = exists ? await host.readConfigFile('jail.d', OVERRIDES_FILE) : '';
  const values = Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)) as Record<
    string,
    string
  >;
  const detail = Object.entries(values)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
  await audited(db, caller, { action: 'jail.source', hostId, target: jail, detail }, () =>
    host.writeConfigFile('jail.d', OVERRIDES_FILE, setIniKeys(current, jail, values), callerLabel(caller)),
  );
  notifyAction(db, caller, { hostId, action: 'changed the source of', target: jail, jail: null });
}

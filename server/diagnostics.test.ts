import { afterEach, describe, expect, it } from 'vitest';
import type { MachineFacts } from '../shared/diagnostics.ts';
import { lastValue, parseFlag, parsePurgeAge } from './connectors/machineFacts.ts';
import { diagnose } from './diagnostics.ts';
import { buildTestApp, fakeConnector, pw } from './test-utils.ts';

const facts = (over: Partial<MachineFacts> = {}): MachineFacts => ({
  dbFile: '/var/lib/fail2ban/fail2ban.sqlite3',
  dbPurgeAge: 86_400,
  logTarget: '/var/log/fail2ban.log',
  db: { readable: true, bytes: 3 * 1024 * 1024, bans: 120, oldestBan: 1_000_000 - 2 * 86_400 },
  log: { readable: true, bytes: 1024 * 1024 },
  increment: { sshd: false, recidive: true },
  ...over,
});
const up = { reachable: true, version: '1.1.0', error: null } as const;
const byId = (checks: ReturnType<typeof diagnose>) => Object.fromEntries(checks.map((c) => [c.id, c]));

describe('fail2ban-client answers', () => {
  it('reads the value after the tree mark', () => {
    expect(lastValue('Current database file is:\n`- /var/lib/fail2ban/fail2ban.sqlite3')).toBe(
      '/var/lib/fail2ban/fail2ban.sqlite3',
    );
    expect(lastValue('Current logging target is:\n`- SYSTEMD-JOURNAL')).toBe('SYSTEMD-JOURNAL');
    expect(lastValue('Current database file is:\n`- None')).toBeNull();
    expect(parsePurgeAge('Current database purge age is:\n`- 86400seconds')).toBe(86_400);
    expect(parsePurgeAge('604800')).toBe(604_800);
    expect([parseFlag('True'), parseFlag('true'), parseFlag('None'), parseFlag('False')]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('checks', () => {
  const firewall = { iptables: '*filter', ipset: null, nft: '' };

  it('reads a healthy machine', () => {
    const checks = byId(
      diagnose({ status: up, jails: ['sshd', 'recidive'], facts: facts(), factsError: null, firewall }, 1_000_000),
    );
    expect(checks.socket).toMatchObject({ status: 'ok', params: { version: '1.1.0' } });
    expect(checks.database).toMatchObject({ status: 'ok', params: { bans: 120, size: 3, days: 2 } });
    // recidive increments while history lasts one day: repeat offenders forgotten
    expect(checks.purge).toMatchObject({ status: 'warn', variant: 'short', params: { days: 1 } });
    expect(checks.log).toMatchObject({ status: 'ok', params: { size: 1 } });
    expect(checks.increment).toMatchObject({ status: 'info', params: { jails: 'sshd' } });
    expect(checks.recidive).toMatchObject({ status: 'ok' });
    expect(checks.firewall).toMatchObject({ status: 'ok', params: { tools: 'iptables, nft' } });
  });

  it('says what BanviewR cannot read', () => {
    const checks = byId(
      diagnose({
        status: up,
        jails: ['sshd'],
        facts: facts({
          db: { readable: false, bytes: null, bans: null, oldestBan: null },
          log: { readable: false, bytes: null },
          increment: { sshd: true },
          dbPurgeAge: 30 * 86_400,
        }),
        factsError: null,
        firewall: { iptables: null, ipset: null, nft: null },
      }),
    );
    expect(checks.database).toMatchObject({ status: 'fail', variant: 'unreadable' });
    expect(checks.log).toMatchObject({
      status: 'warn',
      variant: 'unreadable',
      params: { path: '/var/log/fail2ban.log' },
    });
    expect(checks.purge).toMatchObject({ status: 'ok' });
    expect(checks.increment).toMatchObject({ status: 'ok' });
    expect(checks.recidive).toMatchObject({ status: 'info', variant: 'missing' });
    expect(checks.firewall).toMatchObject({ status: 'warn', variant: 'none' });
  });

  it('keeps the rest when fail2ban is down or the agent is old', () => {
    const down = diagnose({
      status: { reachable: false, version: null, error: 'NO_SOCKET' },
      jails: null,
      facts: null,
      factsError: null,
      firewall: null,
    });
    expect(down).toEqual([{ id: 'socket', status: 'fail', variant: 'NO_SOCKET', params: {} }]);
    const old = byId(diagnose({ status: up, jails: [], facts: null, factsError: 'Update this agent', firewall: null }));
    expect(old.database).toMatchObject({ status: 'info', variant: 'noFacts', params: { error: 'Update this agent' } });
    // recidive needs a file log: journal only, it never sees a ban
    const journal = byId(
      diagnose({
        status: up,
        jails: ['recidive'],
        facts: facts({ logTarget: 'SYSTEMD-JOURNAL' }),
        factsError: null,
        firewall: null,
      }),
    );
    expect(journal.recidive).toMatchObject({ status: 'warn', variant: 'noLog' });
    expect(journal.log).toMatchObject({ status: 'info', variant: 'notFile' });
    const empty = byId(
      diagnose({
        status: up,
        jails: [],
        facts: facts({ log: { readable: true, bytes: 0 } }),
        factsError: null,
        firewall: null,
      }),
    );
    expect(empty.log).toMatchObject({ status: 'warn', variant: 'empty' });
  });
});

describe('diagnostics route', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>;
  afterEach(() => app.close());

  it('runs the checks for admins', async () => {
    app = await buildTestApp({
      connect: () =>
        fakeConnector({
          listJails: async () => [],
          machineFacts: async () => facts({ increment: {} }),
          firewall: async () => ({ iptables: '', ipset: null, nft: null }),
        }),
    });
    const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('diag-admin') },
    });
    const cookie = `bvr_session=${setup.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const res = await app.inject({ method: 'GET', url: '/api/hosts/1/diagnostics', headers: { ...ORIGIN, cookie } });
    const { diagnostics } = res.json().result;
    expect(diagnostics.agent).toBe(false);
    expect(diagnostics.checks.map((c: { id: string }) => c.id)).toEqual([
      'socket',
      'database',
      'purge',
      'log',
      'recidive',
      'firewall',
    ]);
  });
});

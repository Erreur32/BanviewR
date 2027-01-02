import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogLine } from '../shared/logs.ts';
import {
  onNewBans,
  purgeBans,
  readBanHistory,
  readBanStats,
  readDomainStats,
  readThreats,
  syncBans,
  withBanTargets,
  withLineTargets,
} from './banEvents.ts';
import type { RawBan } from './connectors/sqliteReader.ts';
import type { Db } from './db/index.ts';
import { banEvents, hosts } from './db/schema.ts';
import { noGeo } from './geoip.ts';
import { fakeConnector, openTestDb } from './test-utils.ts';

const NOW = Math.floor(Date.now() / 1000);
const ban = (ip: string, timeofban: number, jail = 'sshd'): RawBan => ({
  ip,
  jail,
  timeofban,
  bantime: 600,
  failures: 3,
});
// Same paging as the real reader
const source = (rows: RawBan[]) =>
  fakeConnector({
    bansSince: async (since, limit, offset) => rows.filter((r) => r.timeofban >= since).slice(offset, offset + limit),
  });

let db: Db;
beforeEach(() => {
  db = openTestDb();
});
afterEach(() => db.$client.close());

describe('ban sync', () => {
  it('imports everything once, then only what is new', async () => {
    const rows = [ban('203.0.113.1', NOW - 100), ban('203.0.113.2', NOW - 50)];
    expect(await syncBans(db, source(rows), 1)).toBe(2);
    expect(await syncBans(db, source(rows), 1)).toBe(0);
    rows.push(ban('203.0.113.3', NOW));
    expect(await syncBans(db, source(rows), 1)).toBe(1);
  });

  it('reads past one page', async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ban('203.0.113.1', NOW - 5000 + i));
    expect(await syncBans(db, source(rows), 1)).toBe(2500);
  });

  it('asks from just before the latest ban, to catch late writes', async () => {
    const bansSince = vi.fn(async () => []);
    await syncBans(db, source([ban('203.0.113.1', NOW)]), 1);
    await syncBans(db, fakeConnector({ bansSince }), 1);
    expect(bansSince).toHaveBeenCalledWith(NOW - 300, 2000, 0);
  });

  it('brings in a ban written late and dated long before the newest one, at a whole read', async () => {
    const rows = [ban('203.0.113.1', NOW)];
    await syncBans(db, source(rows), 1);
    // A jail catching up on its log: the ban carries the time of the log line, an hour old
    rows.push(ban('203.0.113.2', NOW - 3600, 'nginx'));
    expect(await syncBans(db, source(rows), 1)).toBe(0);
    expect(await syncBans(db, source(rows), 1, 0, true)).toBe(1);
  });

  it('tells about new bans whoever asked for the read, an unban included', async () => {
    const told: string[] = [];
    onNewBans(db, (hostId, rows) => told.push(...rows.map((r) => `${hostId} ${r.ip}`)));
    // The copy made before an unban passes no callback of its own
    await syncBans(db, source([ban('203.0.113.1', NOW)]), 1);
    expect(told).toEqual(['1 203.0.113.1']);
  });

  it('keeps history after fail2ban purged it', async () => {
    await syncBans(db, source([ban('203.0.113.1', NOW - 90 * 86400), ban('203.0.113.2', NOW)]), 1);
    await syncBans(db, source([]), 1);
    expect(readBanStats(db, 1, 0, noGeo).totalBans).toBe(2);
  });

  it('removes the history with its instance', async () => {
    await syncBans(db, source([ban('203.0.113.1', NOW)]), 1);
    db.delete(hosts).run();
    expect(db.select().from(banEvents).all()).toEqual([]);
  });
});

describe('attacked domains', () => {
  const web = (ip: string, at: number, domain: string, path = '/.env'): RawBan => ({
    ...ban(ip, at, 'npm-4xx'),
    domain,
    path,
  });

  it('ranks the sites with their addresses, jails and paths; sshd bans name none', async () => {
    const rows = [
      web('203.0.113.1', NOW - 30, 'a.example.fr'),
      web('203.0.113.2', NOW - 20, 'a.example.fr', '/wp-login.php'),
      web('203.0.113.2', NOW - 10, 'a.example.fr'),
      web('203.0.113.3', NOW - 5, 'b.example.fr'),
      { ...ban('203.0.113.4', NOW), domain: '', path: '' },
    ];
    await syncBans(db, source(rows), 1);
    const stats = readDomainStats(db, 1, 30, noGeo);
    expect(stats.domains.map((d) => [d.domain, d.bans, d.ips])).toEqual([
      ['a.example.fr', 3, 2],
      ['b.example.fr', 1, 1],
    ]);
    expect(stats.domains[0].jails).toEqual(['npm-4xx']);
    expect(stats.domains[0].paths).toEqual([
      { path: '/.env', bans: 2 },
      { path: '/wp-login.php', bans: 1 },
    ]);
    expect([stats.withDomain, stats.unread]).toEqual([4, 0]);
  });

  it('fills older rows once the instance sends sites, reading back what fail2ban holds', async () => {
    const old = ban('203.0.113.1', NOW - 5000, 'npm-4xx');
    await syncBans(db, source([old]), 1);
    expect(readDomainStats(db, 1, 30, noGeo).unread).toBe(1);
    // A newer agent: its first round with sites reads everything again, once
    await syncBans(
      db,
      source([{ ...old, domain: 'a.example.fr', path: '/' }, web('203.0.113.2', NOW, 'a.example.fr')]),
      1,
    );
    const stats = readDomainStats(db, 1, 30, noGeo);
    expect([stats.domains[0]?.bans, stats.unread]).toEqual([2, 0]);
  });
});

describe('ban retention', () => {
  const rows = [ban('203.0.113.1', NOW - 400 * 86400), ban('203.0.113.2', NOW - 10)];

  it('purges bans older than the cutoff, for one instance', async () => {
    await syncBans(db, source(rows), 1);
    expect(purgeBans(db, 1, NOW - 365 * 86400)).toBe(1);
    expect(
      db
        .select()
        .from(banEvents)
        .all()
        .map((r) => r.ip),
    ).toEqual(['203.0.113.2']);
  });

  it('does not import what the purge would remove', async () => {
    expect(await syncBans(db, source(rows), 1, NOW - 365 * 86400)).toBe(1);
    expect(await syncBans(db, source(rows), 1, NOW - 365 * 86400)).toBe(0);
  });
});

describe('ban stats', () => {
  const twoHosts = async () => {
    const other = db
      .insert(hosts)
      .values({ name: 'b', socketPath: '/b', dbPath: '/b', confPath: '/b' })
      .returning()
      .get();
    await syncBans(
      db,
      source([
        ban('203.0.113.1', NOW - 60),
        ban('203.0.113.1', NOW - 3 * 86400),
        ban('203.0.113.2', NOW - 40 * 86400, 'nginx'),
      ]),
      1,
    );
    await syncBans(db, source([ban('198.51.100.1', NOW)]), other.id);
  };

  it('reads nothing for an empty scope (a token whose instances were all removed)', async () => {
    await twoHosts();
    const none = { ids: [], names: new Map<number, string>() };
    expect(readBanStats(db, none, 0, noGeo)).toMatchObject({ totalBans: 0, topJails: [], slots: [], firstBanAt: null });
    expect(readBanHistory(db, none, { limit: 10 }, noGeo)).toEqual({ bans: [], more: false });
    expect(readThreats(db, none, 24 * 365, noGeo)).toEqual([]);
  });

  it('covers a period, for one instance', async () => {
    await twoHosts();
    const week = readBanStats(db, 1, 7, noGeo);
    expect(week).toMatchObject({
      totalBans: 2,
      uniqueIps: 1,
      topIps: [{ ip: '203.0.113.1', count: 2 }],
      topJails: [{ jail: 'sshd', bans: 2, failures: 6 }],
      // The whole history of the instance, not just the period
      firstBanAt: NOW - 40 * 86400,
    });
  });

  it('covers everything with hourly slots', async () => {
    await twoHosts();
    const all = readBanStats(db, 1, 0, noGeo);
    expect(all).toMatchObject({ totalBans: 3, uniqueIps: 2 });
    expect(all.slots).toHaveLength(3);
    expect(all.slots.every((s) => s.at % 3600 === 0)).toBe(true);
    expect(all.slots[0]?.at).toBeLessThan(all.slots[2]?.at ?? 0);
  });

  it('leaves the slots out when asked, totals unchanged', async () => {
    await twoHosts();
    const light = readBanStats(db, 1, 0, noGeo, false);
    expect(light).toMatchObject({ totalBans: 3, slots: [] });
    expect(light.topJails).toHaveLength(2);
  });

  it('is empty without bans', () => {
    expect(readBanStats(db, 1, 30, noGeo)).toEqual({
      totalBans: 0,
      uniqueIps: 0,
      topIps: [],
      countries: [],
      places: [],
      orgs: [],
      topJails: [],
      slots: [],
      firstBanAt: null,
    });
  });

  it('counts bans per country, unknown addresses left out', async () => {
    await twoHosts();
    const country: Record<string, string> = { '203.0.113.1': 'FR', '203.0.113.2': 'FR' };
    const locate = (ip: string) => (country[ip] ? { country: country[ip], asn: null, org: null } : null);
    const all = readBanStats(db, 1, 0, locate);
    expect(all.countries).toEqual([{ country: 'FR', bans: 3, ips: 2 }]);
    expect(all.topIps[0]?.geo).toEqual({ country: 'FR', asn: null, org: null });
  });
});

describe('threats', () => {
  it('keeps addresses that came back in the window, first and last ban', async () => {
    await syncBans(
      db,
      source([
        ban('203.0.113.1', NOW - 7200),
        ban('203.0.113.1', NOW - 60, 'recidive'),
        ban('203.0.113.2', NOW - 60),
        ban('203.0.113.3', NOW - 2 * 86400),
        ban('203.0.113.3', NOW - 60),
      ]),
      1,
    );
    const threats = readThreats(db, 1, 24, noGeo);
    expect(threats.map((t) => t.ip)).toEqual(['203.0.113.1']);
    expect(threats[0]?.jails.sort()).toEqual(['recidive', 'sshd']);
    expect(threats[0]?.firstBanAt).toBe(new Date((NOW - 7200) * 1000).toISOString());
    expect(threats[0]?.lastBanAt).toBe(new Date((NOW - 60) * 1000).toISOString());
  });
});

describe('the site of a ban outside the history', () => {
  const iso = (s: number) => new Date(s * 1000).toISOString();
  const line = (event: LogLine['event'], at: number, ip = '203.0.113.7'): LogLine => ({
    time: at * 1000,
    logger: 'fail2ban.actions',
    level: 'NOTICE',
    message: `[npm-4xx] ${event} ${ip}`,
    jail: 'npm-4xx',
    ip,
    event,
  });

  beforeEach(async () => {
    await syncBans(
      db,
      source([
        { ...ban('203.0.113.7', NOW - 3600, 'npm-4xx'), domain: 'old.example.org', path: '/wp-login.php' },
        { ...ban('203.0.113.7', NOW - 60, 'npm-4xx'), domain: 'shop.example.org', path: '/.env' },
      ]),
      1,
    );
  });

  it('gives a running ban the site of its row in the history', () => {
    const [known, fresh] = withBanTargets(db, 1, [
      { ip: '203.0.113.7', jail: 'npm-4xx', bannedAt: iso(NOW - 60), bantime: 600, failures: 3 },
      { ip: '203.0.113.8', jail: 'npm-4xx', bannedAt: iso(NOW), bantime: 600, failures: 3 },
    ]);
    expect(known).toMatchObject({ domain: 'shop.example.org', path: '/.env' });
    // Not synced yet: nothing made up
    expect(fresh?.domain).toBeUndefined();
  });

  it('gives ban, unban and already banned lines the site of the latest ban up to them', () => {
    const [banned, before, unbanned, found, other] = withLineTargets(db, 1, [
      line('ban', NOW - 60),
      line('ban', NOW - 3600),
      line('unban', NOW + 540),
      line('found', NOW - 61),
      line('ban', NOW - 60, '198.51.100.1'),
    ]);
    expect(banned?.domain).toBe('shop.example.org');
    expect(before?.domain).toBe('old.example.org');
    expect(unbanned?.domain).toBe('shop.example.org');
    expect(found?.domain).toBeUndefined();
    expect(other?.domain).toBeUndefined();
  });

  it('keeps instances apart', () => {
    expect(withLineTargets(db, 2, [line('ban', NOW - 60)])[0]?.domain).toBeUndefined();
  });
});

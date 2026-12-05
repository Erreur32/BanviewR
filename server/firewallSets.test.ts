import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FirewallDump } from './connectors/connector.ts';
import { forgetFirewallSets, listedSets, parseFirewallSets, searchEntries } from './firewallSets.ts';
import { buildTestApp, fakeConnector, pw } from './test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };

const IPTABLES = `*filter
:INPUT ACCEPT [0:0]
-A INPUT -m set --match-set bvr-bl-1 src -j DROP
-A DOCKER-USER -m set --match-set bvr-bl-1 src -j DROP
-A INPUT -p tcp -m set --match-set f2b-recidive src -j REJECT
COMMIT`;
const IPSET = `create bvr-bl-1 hash:net family inet hashsize 1024 maxelem 200000
add bvr-bl-1 203.0.113.0/24
add bvr-bl-1 198.51.100.7
add bvr-bl-1 192.0.2.1
create bvr-bl-1-6 hash:net family inet6 hashsize 1024 maxelem 200000
add bvr-bl-1-6 2001:db8::/32
create f2b-recidive hash:ip family inet hashsize 1024 maxelem 65536 timeout 0
add f2b-recidive 192.0.2.30 timeout 0
create blacklist hash:ip family inet hashsize 1024 maxelem 65536
add blacklist 198.51.100.99`;
const NFT = JSON.stringify({
  nftables: [
    { set: { family: 'inet', table: 'f2b-table', name: 'addr-set-sshd', type: 'ipv4_addr', elem: ['192.0.2.40'] } },
    {
      rule: { family: 'inet', table: 'f2b-table', chain: 'f2b-chain', expr: [{ match: { right: '@addr-set-sshd' } }] },
    },
  ],
});
const DUMP: FirewallDump = { iptables: IPTABLES, ipset: IPSET, nft: NFT };
const LISTS = [{ id: 1, name: 'Spamhaus DROP', set: 'bvr-bl-1' }];

describe('parseFirewallSets', () => {
  it('lists every set with its owner, family, chains and use', () => {
    const { sets } = listedSets(parseFirewallSets(DUMP, LISTS));
    expect(sets.map((s) => [s.id, s.owner.kind, s.owner.label, s.family, s.entries, s.hooked])).toEqual([
      ['ipset:bvr-bl-1', 'banviewr', 'Spamhaus DROP', 'ipv4', 3, true],
      ['ipset:bvr-bl-1-6', 'banviewr', 'Spamhaus DROP', 'ipv6', 1, false],
      ['nft:inet:f2b-table:addr-set-sshd', 'fail2ban', 'sshd', 'ipv4', 1, true],
      ['ipset:f2b-recidive', 'fail2ban', 'recidive', 'ipv4', 1, true],
      ['ipset:blacklist', 'other', null, 'ipv4', 1, false],
    ]);
    expect(sets[0]).toMatchObject({ type: 'hash:net', chains: ['INPUT', 'DOCKER-USER'] });
  });

  it('says which tools could not be read', () => {
    const result = listedSets(parseFirewallSets({ iptables: null, ipset: null, nft: null }, LISTS));
    expect(result).toEqual({ readable: { ipset: false, nftables: false, iptables: false }, sets: [] });
  });
});

describe('searchEntries', () => {
  const parsed = parseFirewallSets(DUMP, LISTS);
  const query = { ids: ['ipset:bvr-bl-1', 'ipset:bvr-bl-1-6'], q: '', offset: 0, limit: 200 };

  it('sorts the entries of a list and its IPv6 twin numerically, in pages', () => {
    expect(searchEntries(parsed, query)).toEqual({
      total: 4,
      matched: 4,
      entries: ['192.0.2.1', '198.51.100.7', '203.0.113.0/24', '2001:db8::/32'],
      missing: [],
      readable: true,
    });
    expect(searchEntries(parsed, { ...query, offset: 1, limit: 2 }).entries).toEqual([
      '198.51.100.7',
      '203.0.113.0/24',
    ]);
  });

  it('finds the network covering an address, and text anywhere', () => {
    expect(searchEntries(parsed, { ...query, q: '203.0.113.50' })).toMatchObject({
      matched: 1,
      entries: ['203.0.113.0/24'],
    });
    expect(searchEntries(parsed, { ...query, q: '2001:db8::1' }).entries).toEqual(['2001:db8::/32']);
    expect(searchEntries(parsed, { ...query, q: '100.' }).entries).toEqual(['198.51.100.7']);
  });

  it('reports the sets the machine does not have', () => {
    expect(searchEntries(parsed, { ...query, ids: ['ipset:bvr-bl-9'] })).toMatchObject({
      total: 0,
      missing: ['ipset:bvr-bl-9'],
    });
  });
});

describe('firewall set routes', () => {
  let app: FastifyInstance;
  afterEach(async () => {
    forgetFirewallSets(1);
    await app.close();
  });

  it('reads the firewall once for the list and its pages, and needs a session or token', async () => {
    const firewall = vi.fn(async () => DUMP);
    app = await buildTestApp({ connect: () => fakeConnector({ firewall }) });
    const anonymous = await app.inject({ method: 'GET', url: '/api/hosts/1/firewall/sets' });
    expect(anonymous.json().result).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('sets-admin') },
    });
    const cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const get = (url: string) =>
      app
        .inject({ method: 'GET', url: `/api/hosts/1/firewall/sets${url}`, headers: { ...ORIGIN, cookie } })
        .then((r) => r.json().result);
    expect((await get('')).sets).toHaveLength(5);
    expect(await get('/entries?ids=ipset:blacklist&q=198.51')).toMatchObject({ total: 1, entries: ['198.51.100.99'] });
    expect(await get('/entries?ids=ipset:bvr-bl-1&ids=ipset:bvr-bl-1-6&limit=2')).toMatchObject({
      total: 4,
      matched: 4,
    });
    expect(firewall).toHaveBeenCalledTimes(1);
  });

  it("copies another tool's blocking set into the manual list, never an allow list or fail2ban's", async () => {
    const dump: FirewallDump = {
      ...DUMP,
      iptables: `${IPTABLES.replace('COMMIT', '')}-A INPUT -m set --match-set trusted src -j ACCEPT\n-A INPUT -m set --match-set blacklist src -j DROP\nCOMMIT`,
      ipset: `${IPSET}\nadd blacklist 10.0.0.1\ncreate trusted hash:ip family inet\nadd trusted 203.0.113.80`,
    };
    const addToBlocklist = vi.fn(async () => {});
    app = await buildTestApp({ connect: () => fakeConnector({ firewall: async () => dump, addToBlocklist }) });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: ORIGIN,
      payload: { username: 'admin', password: pw('sets-copy') },
    });
    const cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
    const copy = (id: string) =>
      app
        .inject({
          method: 'POST',
          url: '/api/hosts/1/firewall/sets/copy',
          headers: { ...ORIGIN, cookie },
          payload: { id },
        })
        .then((r) => r.json().result);
    // The private address is refused as if typed by hand, the set itself is not touched
    expect(await copy('ipset:blacklist')).toMatchObject({ added: 1, already: 0, refusedTotal: 1 });
    expect(addToBlocklist).toHaveBeenCalledWith(expect.stringMatching(/^bvr-bl-/), ['198.51.100.99'], 'in');
    expect(await copy('ipset:blacklist')).toMatchObject({ added: 0, already: 1 });
    expect(await copy('ipset:trusted')).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await copy('ipset:f2b-recidive')).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await copy('ipset:gone')).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
});

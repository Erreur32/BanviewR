import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogLine } from '../../shared/logs.ts';
import { answerCall } from '../agentRpc.ts';
import type { Fail2banConnector } from '../connectors/connector.ts';
import { buildTestApp, fakeConnector, pw } from '../test-utils.ts';

const ORIGIN = { host: 'bvr.test', origin: 'http://bvr.test' };
const idle = { currentlyFailed: 0, totalFailed: 0, currentlyBanned: 0, totalBanned: 0, fileList: '' };
const line: LogLine = {
  time: 1000,
  logger: 'fail2ban.filter',
  level: 'INFO',
  message: '[sshd] Found 203.0.113.5',
  jail: 'sshd',
  ip: '203.0.113.5',
  event: 'found',
};

let app: Awaited<ReturnType<typeof buildTestApp>>;
afterEach(() => app.close());

async function start(overrides: Partial<Fail2banConnector>) {
  app = await buildTestApp({ connect: () => fakeConnector(overrides) });
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: ORIGIN,
    payload: { username: 'admin', password: pw('logs-admin') },
  });
  const cookie = `bvr_session=${res.cookies.find((c) => c.name === 'bvr_session')?.value}`;
  return (url: string) =>
    app.inject({ method: 'GET', url: `/api${url}`, headers: { ...ORIGIN, cookie } }).then((r) => r.json().result);
}

describe('log routes', () => {
  it('passes the filters to the reader', async () => {
    const logLines = vi.fn(async () => ({ path: '/var/log/fail2ban.log', readable: true, lines: [line], more: false }));
    const get = await start({ logLines });
    expect(await get('/hosts/1/logs?ip=203.0.113.0/24&events=true&limit=50')).toMatchObject({ lines: [line] });
    expect(logLines).toHaveBeenCalledWith({ ip: '203.0.113.0/24', events: true, limit: 50 });
  });

  it('gives attempts against maxretry, banned addresses left out', async () => {
    const attempts = vi.fn(async () => ({
      readable: true,
      attempts: [
        { jail: 'sshd', ip: '203.0.113.5', count: 4, last: 2000 },
        { jail: 'sshd', ip: '198.51.100.7', count: 2, last: 1000 },
        { jail: 'gone', ip: '192.0.2.1', count: 1, last: 1000 },
      ],
    }));
    const get = await start({
      listJails: async () => [{ name: 'sshd', ...idle, bannedIps: ['198.51.100.7'] }],
      jailSettings: async () => ({ bantime: 3600, findtime: 600, maxretry: 5, ignoreip: [] }),
      attempts,
    });
    expect(await get('/hosts/1/attempts')).toEqual({
      ok: true,
      readable: true,
      attempts: [{ jail: 'sshd', ip: '203.0.113.5', count: 4, last: 2000, maxretry: 5, findtime: 600 }],
      geo: {},
    });
    expect(attempts).toHaveBeenCalledWith({ sshd: 600 });
  });
});

describe('agent', () => {
  const call = (method: string, params: unknown[]) => JSON.stringify({ type: 'call', id: 1, method, params });

  it('serves the log only with AGENT_LOGS', async () => {
    const connector = fakeConnector({
      logLines: async () => ({ path: '/var/log/fail2ban.log', readable: true, lines: [], more: false }),
    });
    const off = await answerCall(connector, call('logLines', [{ limit: 10 }]), { write: false });
    expect(off).toMatchObject({ ok: false, code: 'FORBIDDEN', error: 'AGENT_LOGS is off on the agent' });
    const on = await answerCall(connector, call('logLines', [{ limit: 10 }]), { write: false, logs: true });
    expect(on).toMatchObject({ ok: true, value: { readable: true } });
  });
});

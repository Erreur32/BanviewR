import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JailCheck, JailChecks } from '../shared/jailChecks.ts';
import { forgetJailChecks, jailChecksOf, recordJailHealth } from './jailWatch.ts';
import { buildTestApp, fakeConnector } from './test-utils.ts';

const sent = vi.hoisted(() => [] as { hostId: number; issues: string[] }[]);
vi.mock('./notifications.ts', async (actual) => ({
  ...(await actual<typeof import('./notifications.ts')>()),
  notifyJails: (_db: unknown, hostId: number, issues: string[]) => sent.push({ hostId, issues }),
}));

let app: FastifyInstance;
beforeEach(async () => {
  app = await buildTestApp();
  sent.length = 0;
  forgetJailChecks();
});
afterEach(() => app.close());

const jail = (name: string, state: JailCheck['state']): JailCheck => ({
  jail: name,
  state,
  source: 'file',
  files: 1,
  lines: 100,
  matched: state === 'ok' ? 3 : 0,
  failures: state === 'blind' ? 40 : 0,
  hint: null,
  detail: null,
});
const checks = (...jails: JailCheck[]): JailChecks => ({ jails, stale: [] });

describe('jail watch', () => {
  it('tells a change, not every check', () => {
    // First look, every jail fine: nothing to say
    recordJailHealth(app.db, 1, checks(jail('sshd', 'ok'), jail('nginx', 'quiet')));
    expect(sent).toEqual([]);
    recordJailHealth(app.db, 1, checks(jail('sshd', 'blind')));
    recordJailHealth(app.db, 1, checks(jail('sshd', 'blind')));
    expect(sent).toEqual([{ hostId: 1, issues: ['blind:sshd'] }]);
    recordJailHealth(app.db, 1, checks(jail('sshd', 'ok')));
    expect(sent.at(-1)).toEqual({ hostId: 1, issues: [] });
  });

  it('speaks up at the first look only when there are issues', () => {
    recordJailHealth(app.db, 1, {
      jails: [],
      stale: [
        { file: 'filter.d/sshd.conf', packaged: 'filter.d/sshd.conf.dpkg-dist', used: true },
        { file: 'action.d/pf.conf', packaged: 'action.d/pf.conf.dpkg-dist', used: false },
      ],
    });
    expect(sent).toEqual([{ hostId: 1, issues: ['stale:filter.d/sshd.conf'] }]);
  });

  it('keeps a result a few minutes, fresh asks again', async () => {
    const jailChecks = vi.fn(async () => checks(jail('sshd', 'ok')));
    const connector = fakeConnector({ jailChecks });
    const first = await jailChecksOf(app.db, 1, connector, false, 1_000_000);
    await jailChecksOf(app.db, 1, connector, false, 1_000_000 + 60_000);
    expect(jailChecks).toHaveBeenCalledTimes(1);
    expect(first.checkedAt).toBe(new Date(1_000_000).toISOString());
    await jailChecksOf(app.db, 1, connector, true, 1_000_000 + 120_000);
    expect(jailChecks).toHaveBeenCalledTimes(2);
    await jailChecksOf(app.db, 1, connector, false, 1_000_000 + 120_000 + 11 * 60_000);
    expect(jailChecks).toHaveBeenCalledTimes(3);
  });
});

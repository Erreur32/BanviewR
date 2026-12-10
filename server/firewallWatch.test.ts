import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FirewallAlignment } from '../shared/firewall.ts';
import { recordAlignment, storedAlignment } from './firewallWatch.ts';
import { buildTestApp } from './test-utils.ts';

const sent = vi.hoisted(() => [] as { hostId: number; state: string; issues: string[] }[]);
vi.mock('./notifications.ts', async (actual) => ({
  ...(await actual<typeof import('./notifications.ts')>()),
  notifyFirewall: (_db: unknown, hostId: number, state: string, issues: string[]) =>
    sent.push({ hostId, state, issues }),
}));

let app: FastifyInstance;
beforeEach(async () => {
  app = await buildTestApp();
  sent.length = 0;
});
afterEach(() => app.close());

const alignment = (state: FirewallAlignment['state'], issues: FirewallAlignment['issues'] = []): FirewallAlignment => ({
  state,
  managers: [],
  docker: false,
  legacy: false,
  mechanisms: ['nftables'],
  issues,
});
const legacyMixed = alignment('issues', [{ severity: 'critical', kind: 'legacy-mixed', targets: [] }]);

describe('firewall alignment watch', () => {
  it('tells a change, not every check', () => {
    // First look, aligned: nothing to say
    recordAlignment(app, 1, alignment('aligned'));
    expect(sent).toEqual([]);
    recordAlignment(app, 1, legacyMixed);
    recordAlignment(app, 1, legacyMixed);
    expect(sent).toEqual([{ hostId: 1, state: 'issues', issues: ['legacy-mixed'] }]);
    // Advice only (info) is still aligned
    recordAlignment(app, 1, alignment('aligned', [{ severity: 'info', kind: 'docker-forward', targets: [] }]));
    expect(sent.at(-1)).toEqual({ hostId: 1, state: 'aligned', issues: [] });
    // Unreadable (agent offline) changes nothing
    recordAlignment(app, 1, alignment('unknown'));
    expect(sent).toHaveLength(2);
  });

  it('speaks up at the first look only when there are issues', () => {
    recordAlignment(app, 1, legacyMixed);
    expect(sent).toEqual([{ hostId: 1, state: 'issues', issues: ['legacy-mixed'] }]);
  });

  it('keeps the last state for the library', () => {
    expect(storedAlignment(app, 1)).toBeNull();
    recordAlignment(app, 1, alignment('unknown'));
    expect(storedAlignment(app, 1)).toBeNull();
    recordAlignment(app, 1, legacyMixed);
    expect(storedAlignment(app, 1)).toMatchObject({ state: 'issues', kinds: ['legacy-mixed'] });
  });
});

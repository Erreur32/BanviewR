import { describe, expect, it } from 'vitest';
import type { HostRow } from '../shared/hosts.ts';
import { configAccess } from './configAccess.ts';

const local = { mode: 'external', agent: null } as HostRow;
const agent = (over: Partial<NonNullable<HostRow['agent']>> = {}) =>
  ({
    mode: 'agent',
    agent: { online: true, version: '0.39.1', write: true, config: true, configWrite: true, ...over },
  }) as HostRow;
const base = { readOnly: false, role: 'admin' as const };

describe('configAccess', () => {
  it('is full on a local instance whose jail.d is writable', () => {
    expect(configAccess({ ...base, purpose: 'edit', host: local, persistable: true })).toEqual({
      blocked: [],
      warnings: [],
    });
    expect(configAccess({ ...base, purpose: 'create', host: local, writable: ['jail.d', 'filter.d'] })).toEqual({
      blocked: [],
      warnings: [],
    });
  });

  it('tells every reason at once, and no warning while blocked', () => {
    const access = configAccess({
      purpose: 'edit',
      readOnly: true,
      role: 'operator',
      host: agent({ write: false, config: false }),
      persistable: false,
    });
    expect(access).toEqual({ blocked: ['readOnly', 'notAdmin', 'agentNoWrite', 'agentConfigOff'], warnings: [] });
  });

  it('asks for AGENT_CONFIG=true when it is read, and for an update when the agent is too old', () => {
    expect(configAccess({ ...base, purpose: 'edit', host: agent({ configWrite: false }) }).blocked).toEqual([
      'agentConfigRead',
    ]);
    expect(configAccess({ ...base, purpose: 'edit', host: agent({ version: '0.11.1' }) }).blocked).toEqual([
      'agentOld',
    ]);
  });

  it('only says offline for an agent that is not connected', () => {
    expect(configAccess({ ...base, purpose: 'edit', host: agent({ online: false, write: false }) }).blocked).toEqual([
      'agentOffline',
    ]);
  });

  it('warns that changes are lost at the next reload when jail.d is read-only', () => {
    expect(configAccess({ ...base, purpose: 'edit', host: local, persistable: false })).toEqual({
      blocked: [],
      warnings: ['notPersistable'],
    });
  });

  it('cannot create without jail.d, and only with an existing filter without filter.d', () => {
    expect(configAccess({ ...base, purpose: 'create', host: local, writable: ['filter.d'] }).blocked).toEqual([
      'jailDirReadOnly',
    ]);
    expect(configAccess({ ...base, purpose: 'create', host: agent(), writable: ['jail.d'] })).toEqual({
      blocked: [],
      warnings: ['filterDirReadOnly'],
    });
  });
});

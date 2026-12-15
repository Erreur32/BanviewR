import { AppError } from '../appError.ts';
import type { Fail2banConnector } from './connector.ts';

// An agent's instance seen from outside the server process (MCP over stdio): the agent's connection
// lives in the server. A local connector here would act on this machine in the agent's name.
export function serverOnlyConnector(): Fail2banConnector {
  const status = () => Promise.resolve({ reachable: false, version: null, error: 'AGENT_OFFLINE' as const });
  return new Proxy({ status } as unknown as Fail2banConnector, {
    get: (target, method) =>
      method === 'status'
        ? target.status
        : () => {
            throw new AppError('UNAVAILABLE', 'A remote instance: reach it through the HTTP MCP endpoint');
          },
  });
}

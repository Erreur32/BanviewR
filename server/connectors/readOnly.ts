import { AppError } from '../errors.ts';
import type { Fail2banConnector } from './connector.ts';

// The connector methods that change fail2ban or the firewall
type WriteMethod =
  | 'ban'
  | 'unban'
  | 'jailAction'
  | 'unbanMany'
  | 'setJailSettings'
  | 'setLoglevel'
  | 'writeConfigFile'
  | 'writeConfigFiles'
  | 'setHostActions'
  | 'loadBlocklist'
  | 'dropBlocklist'
  | 'addToBlocklist'
  | 'removeFromBlocklist'
  | 'setBlocklistDirection';
export type ConnectorReads = Omit<Fail2banConnector, WriteMethod>;

// READ_ONLY=true: what every refused change answers
export const readOnlyRefusal = () => new AppError('READ_ONLY', 'BanviewR runs read-only (READ_ONLY=true)');

// A connector with every change refused before anything runs: reads go through untouched.
// One place for every caller (routes, MCP, background tasks), so none can slip past.
export function refuseWrites(connector: ConnectorReads, refusal: () => AppError): Fail2banConnector {
  const refuse = async () => {
    throw refusal();
  };
  return {
    ...connector,
    ban: refuse,
    unban: refuse,
    jailAction: refuse,
    unbanMany: refuse,
    setJailSettings: refuse,
    setLoglevel: refuse,
    writeConfigFile: refuse,
    writeConfigFiles: refuse,
    setHostActions: refuse,
    loadBlocklist: refuse,
    dropBlocklist: refuse,
    addToBlocklist: refuse,
    removeFromBlocklist: refuse,
    setBlocklistDirection: refuse,
  };
}

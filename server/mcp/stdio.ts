import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { type Principal, tokenPrincipal } from '../auth/access.ts';
import { resolveApiToken } from '../auth/apiTokens.ts';
import { config } from '../config.ts';
import { localConnector } from '../connectors/local.ts';
import { readOnlyRefusal, refuseWrites } from '../connectors/readOnly.ts';
import { serverOnlyConnector } from '../connectors/serverOnly.ts';
import { openDb } from '../db/index.ts';
import { AppError } from '../errors.ts';
import { openGeoIp } from '../geoip.ts';
import { buildMcpServer } from './server.ts';

// Local MCP: same tools, tokens and audit log as HTTP. stdout carries the protocol, logs go to stderr.
const secret = process.env.BANVIEWR_TOKEN;
if (!secret) {
  console.error('BANVIEWR_TOKEN is required: an API token created in BanviewR');
  process.exit(1);
}

const db = openDb(join(config.dataDir, 'banviewr.db'), {
  socketPath: config.f2bSocket,
  dbPath: config.f2bDb,
  confPath: config.f2bConf,
});

const LOCAL_IP = '127.0.0.1';

function caller(): { principal: Principal; ip: string } {
  const token = resolveApiToken(db, secret as string, LOCAL_IP);
  if (!token)
    throw new AppError('UNAUTHORIZED', 'API token invalid, revoked, expired or not allowed from this machine');
  return { principal: tokenPrincipal(token), ip: LOCAL_IP };
}

try {
  const server = buildMcpServer({
    db,
    // Read-only: write tools hidden, and the connector refuses changes all the same
    connect: (host) => {
      if (host.mode === 'agent') return serverOnlyConnector();
      const connector = localConnector(host, config.f2bClient);
      return config.readOnly ? refuseWrites(connector, readOnlyRefusal) : connector;
    },
    writeEnabled: config.mcpWrite && !config.readOnly,
    locate: openGeoIp(join(config.dataDir, 'geoip')).locate,
    caller,
    logError: (err) => console.error(err),
  });
  await server.connect(new StdioServerTransport());
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

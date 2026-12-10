import { existsSync } from 'node:fs';
import { z } from 'zod';

// The .env of the working folder, when there is one: the real environment wins over it
if (existsSync('.env')) process.loadEnvFile('.env');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3025),
  // Loopback by default: this UI drives the host firewall
  HOST: z.string().min(1).default('127.0.0.1'),
  // Proxies whose X-Forwarded-* headers are trusted (client IP, protocol).
  // 'loopback' covers the Vite dev proxy and a reverse proxy on the same machine.
  TRUST_PROXY: z.string().min(1).default('loopback'),
  DATA_DIR: z.string().min(1).default('./data'),
  // Seed values for the local host, editable later from the UI
  F2B_SOCKET: z.string().min(1).default('/var/run/fail2ban/fail2ban.sock'),
  F2B_DB: z.string().min(1).default('/var/lib/fail2ban/fail2ban.sqlite3'),
  F2B_CONF: z.string().min(1).default('/etc/fail2ban'),
  // Client command: the dev setup points it at scripts/dev-f2b-client.sh (the dev host has no fail2ban)
  F2B_CLIENT: z.string().min(1).default('fail2ban-client'),
  // The embedded fail2ban-server can only start when set, and only inside a container
  EMBEDDED_ALLOWED: z.stringbool().default(false),
  // Write tools stay hidden from every MCP client unless switched on
  MCP_WRITE: z.stringbool().default(false),
  // Look only: nothing changes fail2ban or the firewall (bans, jails, blocklists, embedded mode),
  // from the UI, the API, MCP or a background task. Only the environment can lift it.
  READ_ONLY: z.stringbool().default(false),
  // Ban history is personal data: days kept, 0 = no limit
  BAN_HISTORY_DAYS: z.coerce.number().int().min(0).max(36500).default(365),
  // HTTPS port for agents that reach this server by IP: its own certificate, pinned by the agents.
  // Serves the agent's two routes only. Unset: off.
  AGENT_TLS_PORT: z.coerce.number().int().min(1).max(65535).optional(),
});

function loadConfig() {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
    process.exit(1);
  }
  const env = parsed.data;
  return {
    port: env.PORT,
    host: env.HOST,
    isDev: env.NODE_ENV !== 'production',
    trustProxy: env.TRUST_PROXY,
    dataDir: env.DATA_DIR,
    f2bSocket: env.F2B_SOCKET,
    f2bDb: env.F2B_DB,
    f2bConf: env.F2B_CONF,
    f2bClient: env.F2B_CLIENT,
    embeddedAllowed: env.EMBEDDED_ALLOWED,
    mcpWrite: env.MCP_WRITE,
    readOnly: env.READ_ONLY,
    banHistoryDays: env.BAN_HISTORY_DAYS,
    agentTlsPort: env.AGENT_TLS_PORT ?? null,
  };
}

export const config = loadConfig();

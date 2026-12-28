import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadAgentTls, startAgentTlsServer } from './agentTls.ts';
import { startAgentUpdates } from './agentUpdates.ts';
import { buildApp } from './app.ts';
import { loadSecretKey } from './auth/secretBox.ts';
import { sealStoredSecrets } from './auth/twoFactor.ts';
import { startBanSync } from './banEvents.ts';
import { startBlocklistRefresh } from './blocklists.ts';
import { startCloudflareSync } from './cloudflareSync.ts';
import { config } from './config.ts';
import { detectLocalFail2ban } from './connectors/detect.ts';
import { localConnector } from './connectors/local.ts';
import { openDb } from './db/index.ts';
import { detectFirewall } from './embedded.ts';
import { startFirewallWatch } from './firewallWatch.ts';
import { openGeoIp } from './geoip.ts';
import { startGeoIpUpdates } from './geoipUpdates.ts';
import { startTimedUnbans } from './jailSettings.ts';
import { startJailWatch } from './jailWatch.ts';
import { startManualExpiry } from './manualBlocklist.ts';
import { startProblemWatch } from './problemWatch.ts';
import { startUpdateChecks } from './updateCheck.ts';

const db = openDb(join(config.dataDir, 'banviewr.db'), {
  socketPath: config.f2bSocket,
  dbPath: config.f2bDb,
  confPath: config.f2bConf,
});

const secretKey = loadSecretKey(config.dataDir);
const totpSecrets = sealStoredSecrets(db, secretKey);

const detection = await detectLocalFail2ban(config.f2bSocket);
const agentTls = config.agentTlsPort ? loadAgentTls(config.dataDir) : null;
// Vite serves the web app in development
const webRoot = resolve('dist');

const app = await buildApp(
  db,
  {
    connect: (host) => localConnector(host, config.f2bClient),
    detection,
    embedded: {
      dataDir: config.dataDir,
      allowed: config.embeddedAllowed,
      inContainer: existsSync('/.dockerenv'),
      detect: (ignorePids) => detectLocalFail2ban(config.f2bSocket, { ignorePids }),
      firewall: detectFirewall,
      clientBin: config.f2bClient,
    },
    mcpWrite: config.mcpWrite,
    readOnly: config.readOnly,
    secretKey,
    geo: openGeoIp(join(config.dataDir, 'geoip')),
    webRoot: !config.isDev && existsSync(webRoot) ? webRoot : undefined,
    agentTls: agentTls && config.agentTlsPort ? { port: config.agentTlsPort, fingerprint: agentTls.fingerprint } : null,
  },
  {
    trustProxy: config.trustProxy,
    logger: config.isDev
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' } } }
      : true,
  },
);
app.log.info(detection, 'Local fail2ban detection');
if (totpSecrets.sealed > 0) app.log.info({ accounts: totpSecrets.sealed }, 'Two-factor secrets encrypted');
if (totpSecrets.unreadable.length > 0) {
  app.log.error(
    { accounts: totpSecrets.unreadable },
    'Two-factor secrets unreadable: secret.key was lost or replaced. Put the old file back, or sign in with a recovery code and set two-factor up again',
  );
}
startBanSync(app, config.banHistoryDays);
startBlocklistRefresh(app);
startManualExpiry(app);
startAgentUpdates(app);
startTimedUnbans(app);
startGeoIpUpdates(app);
startUpdateChecks(app);
startFirewallWatch(app);
startJailWatch(app);
startProblemWatch(app);
startCloudflareSync(app);
app.embedded.startWatch();
void app.embedded.resume();

async function shutdown(signal: string) {
  app.log.info(`${signal} received, shutting down`);
  try {
    // Closes the HTTP server, then the database through the onClose hook
    await app.close();
    process.exit(0);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

try {
  await app.listen({ port: config.port, host: config.host });
  if (agentTls && config.agentTlsPort) {
    await startAgentTlsServer(app, agentTls, config.agentTlsPort, config.host);
    app.log.info({ port: config.agentTlsPort, fingerprint: agentTls.fingerprint }, 'Agent HTTPS port open');
  }
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { eq } from 'drizzle-orm';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { AGENT_MESSAGE_MAX } from '../shared/agents.ts';
import type { LocalDetection } from '../shared/hosts.ts';
import { type AgentHub, createAgentHub } from './agentHub.ts';
import { recordAudit } from './audit.ts';
import { registerAccessControl } from './auth/access.ts';
import { agentConnector } from './connectors/agent.ts';
import type { ConnectorFactory, Fail2banConnector } from './connectors/connector.ts';
import { readOnlyRefusal, refuseWrites } from './connectors/readOnly.ts';
import type { Db } from './db/index.ts';
import { agents } from './db/schema.ts';
import { createEmbedded, type Embedded, type EmbeddedOptions, settingsStore } from './embedded.ts';
import { registerErrorHandling } from './errors.ts';
import type { GeoIp } from './geoip.ts';
import { clientKey } from './ipRange.ts';
import { notifyEmbeddedStop } from './notifications.ts';
import { registerOpenApi } from './openapi.ts';
import { agentRoutes } from './routes/agents.ts';
import { alertRoutes } from './routes/alerts.ts';
import { allRoutes } from './routes/all.ts';
import { approvalRoutes } from './routes/approvals.ts';
import { auditRoutes } from './routes/audit.ts';
import { authRoutes } from './routes/auth.ts';
import { avatarRoutes } from './routes/avatars.ts';
import { blocklistRoutes } from './routes/blocklists.ts';
import { cloudflareRoutes } from './routes/cloudflare.ts';
import { configRoutes } from './routes/config.ts';
import { configLibraryRoutes } from './routes/configLibrary.ts';
import { embeddedRoutes } from './routes/embedded.ts';
import { faviconRoutes } from './routes/favicons.ts';
import { firewallSetRoutes } from './routes/firewallSets.ts';
import { geoipRoutes } from './routes/geoip.ts';
import { healthRoutes } from './routes/health.ts';
import { hostRoutes } from './routes/hosts.ts';
import { ipNoteRoutes } from './routes/ipNotes.ts';
import { ipRoutes } from './routes/ips.ts';
import { jailRoutes } from './routes/jails.ts';
import { logRoutes } from './routes/logs.ts';
import { mcpRoutes } from './routes/mcp.ts';
import { tokenRoutes } from './routes/tokens.ts';
import { twoFactorRoutes } from './routes/twoFactor.ts';
import { updateRoutes } from './routes/updates.ts';
import { userRoutes } from './routes/users.ts';
import { webhookRoutes } from './routes/webhooks.ts';
import { serveWebApp } from './webApp.ts';

export type AppDeps = {
  connect: ConnectorFactory;
  detection: LocalDetection;
  embedded: EmbeddedOptions;
  mcpWrite: boolean;
  // READ_ONLY=true: every change to fail2ban or the firewall is refused
  readOnly: boolean;
  // Seals the two-factor secrets in the database (DATA_DIR/secret.key)
  secretKey: Buffer;
  geo: GeoIp;
  // Built web app folder, served when set
  webRoot?: string;
  // AGENT_TLS_PORT: where agents reach this server by IP in https, and its certificate's fingerprint
  agentTls?: { port: number; fingerprint: string } | null;
};

declare module 'fastify' {
  interface FastifyInstance extends Omit<AppDeps, 'embedded'> {
    db: Db;
    embedded: Embedded;
    agents: AgentHub;
  }
}

// The config right an agent announced, as one value
function configAccessOf(p: { config: boolean; configWrite: boolean }): 'off' | 'read' | 'write' {
  if (p.configWrite) return 'write';
  return p.config ? 'read' : 'off';
}

export async function buildApp(db: Db, deps: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate('db', db);
  app.decorate('secretKey', deps.secretKey);
  app.decorate(
    'agents',
    createAgentHub(app.log, (hostId, presence) => {
      const seen = { lastSeenAt: new Date() };
      const values = presence
        ? {
            ...seen,
            lastIp: presence.ip,
            version: presence.version,
            writeEnabled: presence.write,
            runtime: presence.runtime,
            configAccess: configAccessOf(presence),
            blocklistsEnabled: presence.blocklists,
            logsEnabled: presence.logs,
            autoUpdateAllowed: presence.autoUpdate,
          }
        : seen;
      // The machine now allows updates (installed or reinstalled with --auto-update): that box was the
      // admin's choice, so the switch here turns on with it. Only on that change, never again after:
      // an admin who turns the switch off later keeps it off
      const before = presence && db.select().from(agents).where(eq(agents.hostId, hostId)).get();
      const switchOn = presence?.autoUpdate && before && !before.autoUpdateAllowed && !before.autoUpdate;
      db.update(agents)
        .set(switchOn ? { ...values, autoUpdate: true } : values)
        .where(eq(agents.hostId, hostId))
        .run();
      if (switchOn) {
        recordAudit(
          db,
          { principal: null, ip: 'system' },
          { action: 'agent.autoUpdate', ok: true, hostId, detail: 'on' },
        );
      }
    }),
  );
  // Read-only: the connector itself refuses changes, whoever asks (route, MCP, background task)
  app.decorate('connect', (host) => {
    const connector = connectorFor(host);
    if (!deps.readOnly) return connector;
    return refuseWrites(connector, readOnlyRefusal);
  });
  // A jail started, reloaded or changed on the embedded fail2ban gets the base ignoreip back at once, not a minute later
  function connectorFor(host: Parameters<ConnectorFactory>[0]): Fail2banConnector {
    if (host.mode === 'agent') return agentConnector(app.agents, host);
    const connector = deps.connect(host);
    if (host.mode !== 'embedded') return connector;
    return {
      ...connector,
      async jailAction(jail, action, by) {
        await connector.jailAction(jail, action, by);
        await app.embedded.enforceIgnoreip();
      },
      // A settings change could drop the base ignoreip (the LAN): it comes back at once
      async setJailSettings(jail, change, by) {
        const done = await connector.setJailSettings(jail, change, by);
        await app.embedded.enforceIgnoreip();
        return done;
      },
      async setHostActions(actions, by) {
        await connector.setHostActions(actions, by);
        await app.embedded.enforceIgnoreip();
      },
      async writeConfigFile(dir, name, content, by) {
        await connector.writeConfigFile(dir, name, content, by);
        await app.embedded.enforceIgnoreip();
      },
    };
  }
  app.decorate('detection', deps.detection);
  app.decorate('readOnly', deps.readOnly);
  // Read-only hides the MCP write tools too
  app.decorate('mcpWrite', deps.mcpWrite && !deps.readOnly);
  app.decorate('geo', deps.geo);
  app.decorate('agentTls', deps.agentTls ?? null);
  app.decorate(
    'embedded',
    createEmbedded({
      ...deps.embedded,
      readOnly: deps.readOnly,
      detection: deps.detection,
      store: settingsStore(db),
      log: app.log,
      onHostStop: (found) => notifyEmbeddedStop(db, found),
      onTrialEnd: () =>
        recordAudit(
          db,
          { principal: null, ip: 'system' },
          {
            action: 'embedded.trialExpired',
            ok: true,
            target: 'embedded',
            detail: 'Trial start not confirmed in time, stopped',
          },
        ),
    }),
  );
  app.addHook('onClose', async () => {
    app.agents.close();
    // Kept enabled: it comes back with the next start
    await app.embedded.stop(true);
    db.$client.close();
  });
  registerErrorHandling(app, deps.webRoot && readFileSync(join(deps.webRoot, 'index.html'), 'utf8'));

  // The app is often reached over plain HTTP on a LAN, where upgrading would block its own assets
  await app.register(helmet, { contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } });
  // Per IP, auth routes set a stricter limit
  // Every route's limit counts an IPv6 client by its /64, not by each address it can pick
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute', keyGenerator: (req) => clientKey(req.ip) });
  // Agents send large pages of bans and firewall dumps
  await app.register(websocket, { options: { maxPayload: AGENT_MESSAGE_MAX } });
  await registerAccessControl(app);
  await registerOpenApi(app);

  await app.register(
    async (api) => {
      await api.register(healthRoutes);
      await api.register(authRoutes);
      await api.register(twoFactorRoutes);
      await api.register(approvalRoutes);
      await api.register(configRoutes);
      await api.register(configLibraryRoutes);
      await api.register(userRoutes);
      await api.register(avatarRoutes);
      await api.register(tokenRoutes);
      await api.register(auditRoutes);
      await api.register(hostRoutes);
      await api.register(jailRoutes);
      await api.register(allRoutes);
      await api.register(alertRoutes);
      await api.register(faviconRoutes);
      await api.register(mcpRoutes);
      await api.register(geoipRoutes);
      await api.register(ipRoutes);
      await api.register(ipNoteRoutes);
      await api.register(updateRoutes);
      await api.register(webhookRoutes);
      await api.register(blocklistRoutes);
      await api.register(cloudflareRoutes);
      await api.register(firewallSetRoutes);
      await api.register(logRoutes);
      await api.register(embeddedRoutes);
      await api.register(agentRoutes);
    },
    { prefix: '/api' },
  );
  if (deps.webRoot) await serveWebApp(app, deps.webRoot);
  return app;
}

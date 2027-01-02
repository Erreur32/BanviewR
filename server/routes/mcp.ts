import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { alertRights, readAlerts } from '../alerts.ts';
import { AppError } from '../errors.ts';
import { CLIENT_RATE_LIMIT } from '../http.ts';
import { buildMcpServer } from '../mcp/server.ts';
import { summaryOf } from '../summary.ts';

const MCP = { access: 'read', mcp: true, rateLimit: CLIENT_RATE_LIMIT } as const;

// Stateless: a server per request and no session, so every call is authenticated on its own.
// The body is a JSON-RPC message, validated by the MCP SDK.
export const mcpRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post('/mcp', { config: MCP, schema: { body: z.unknown() } }, async (req, reply) => {
    const { principal } = req;
    if (principal?.kind !== 'token') throw new AppError('FORBIDDEN', 'MCP needs an API token');
    // A batch would run many tools for one request of the rate limit. Gone from MCP since 2025-06-18.
    if (Array.isArray(req.body) && req.body.length > 1) {
      reply.code(400);
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'One message per request, no batch' } };
    }
    const server = buildMcpServer({
      db: app.db,
      connect: app.connect,
      writeEnabled: app.mcpWrite,
      locate: app.geo.locate,
      caller: () => ({ principal, ip: req.ip }),
      logError: (err) => req.log.error(err),
      live: {
        summary: (list) => summaryOf(app, list),
        alerts: (list, caller) => readAlerts(app, list, alertRights(caller)),
      },
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    reply.raw.on('close', () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    reply.hijack();
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });

  // No server-to-client stream and no session to delete. MCP clients expect a real 405 here.
  for (const method of ['GET', 'DELETE'] as const) {
    app.route({
      method,
      url: '/mcp',
      config: MCP,
      schema: { response: { 405: z.object({ error: z.string() }) } },
      handler: async (_, reply) => {
        reply.code(405);
        return { error: 'Stateless MCP endpoint, use POST' };
      },
    });
  }
};

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { approvalRow } from '../../shared/approvals.ts';
import { decideApproval, listApprovals } from '../approvals.ts';
import { AppError } from '../errors.ts';
import { CLIENT_RATE_LIMIT, idParams, ok } from '../http.ts';

// Deciding is for a person in the web app: a token, the AI's included, can never approve a change.
// write: the same people who may ban by hand. Not under :hostId, so the instance is checked inside.
const DECIDE = {
  access: 'write',
  sessionOnly: true,
  changesFail2ban: true,
  rateLimit: { max: 30, timeWindow: '1 minute' },
} as const;

export const approvalRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  const principal = (req: { principal: Parameters<typeof listApprovals>[1] | null }) => {
    if (!req.principal) throw new AppError('UNAUTHORIZED', 'Authentication required');
    return req.principal;
  };

  app.get(
    '/approvals',
    {
      config: { access: 'read', rateLimit: CLIENT_RATE_LIMIT },
      schema: {
        querystring: z.object({ pending: z.stringbool().default(true) }),
        response: { 200: okResponse({ approvals: z.array(approvalRow) }) },
      },
    },
    async (req) => ok({ approvals: listApprovals(db, principal(req), req.query.pending) }),
  );

  for (const verb of ['approve', 'refuse'] as const) {
    app.post(
      `/approvals/:id/${verb}`,
      { config: DECIDE, schema: { params: idParams, response: { 200: okResponse() } } },
      async (req) => {
        await decideApproval(
          db,
          app.connect,
          { principal: principal(req), ip: req.ip },
          req.params.id,
          verb === 'approve',
        );
        return ok();
      },
    );
  }
};

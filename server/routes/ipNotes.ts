import { eq, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { okResponse } from '../../shared/api.ts';
import { ipNote, ipNoteBody, ipTag, ipTagBody } from '../../shared/ipNotes.ts';
import { AppError } from '../appError.ts';
import { audit } from '../audit.ts';
import { ipTags } from '../db/schema.ts';
import { CLIENT_RATE_LIMIT, idParams, ok } from '../http.ts';
import { listNotes, listTags, setNote } from '../ipNotes.ts';

const limited = { rateLimit: CLIENT_RATE_LIMIT } as const;

// Notes cover every instance: a token kept to some of them neither reads nor changes them
const keptToSome = (req: FastifyRequest) => Boolean(req.principal?.hostIds);
function assertAllInstances(req: FastifyRequest) {
  if (keptToSome(req)) throw new AppError('FORBIDDEN', 'Notes are shared by every instance');
}

// Comments and tags on addresses: nothing here touches fail2ban
export const ipNoteRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/ip-tags',
    { config: { access: 'read', ...limited }, schema: { response: { 200: okResponse({ tags: z.array(ipTag) }) } } },
    async (req) => ok({ tags: keptToSome(req) ? [] : listTags(app.db) }),
  );

  app.post(
    '/ip-tags',
    {
      config: { access: 'write', ...limited },
      schema: { body: ipTagBody, response: { 200: okResponse({ tag: ipTag }) } },
    },
    async (req) => {
      assertAllInstances(req);
      const { name, color } = req.body;
      const taken = app.db
        .select({ id: ipTags.id })
        .from(ipTags)
        .where(sql`lower(${ipTags.name}) = lower(${name})`)
        .get();
      if (taken) throw new AppError('CONFLICT', `A tag named ${name} already exists`);
      const { id } = app.db.insert(ipTags).values({ name, color }).returning({ id: ipTags.id }).get();
      audit(req, { action: 'tag.create', ok: true, target: name });
      return ok({ tag: { id, name, color } });
    },
  );

  // Taken off every address that has it
  app.delete(
    '/ip-tags/:id',
    { config: { access: 'admin', ...limited }, schema: { params: idParams, response: { 200: okResponse() } } },
    async (req) => {
      assertAllInstances(req);
      const gone = app.db.delete(ipTags).where(eq(ipTags.id, req.params.id)).returning({ name: ipTags.name }).get();
      if (!gone) throw new AppError('NOT_FOUND', 'Unknown tag');
      audit(req, { action: 'tag.delete', ok: true, target: gone.name });
      return ok();
    },
  );

  app.get(
    '/ip-notes',
    { config: { access: 'read', ...limited }, schema: { response: { 200: okResponse({ notes: z.array(ipNote) }) } } },
    async (req) => {
      const notes = keptToSome(req) ? [] : [...listNotes(app.db)].map(([entry, note]) => ({ entry, ...note }));
      return ok({ notes });
    },
  );

  app.put(
    '/ip-notes',
    { config: { access: 'write', ...limited }, schema: { body: ipNoteBody, response: { 200: okResponse() } } },
    async (req) => {
      assertAllInstances(req);
      setNote(app.db, req, req.body);
      return ok();
    },
  );
};

import { eq, sql } from 'drizzle-orm';
import type { IpNoteBody, IpTag } from '../shared/ipNotes.ts';
import { type AllowNote, allowKey } from './allowlist.ts';
import { AppError } from './appError.ts';
import { type Caller, recordAudit } from './audit.ts';
import type { Db } from './db/index.ts';
import { ipNotes, ipNoteTags, ipTags } from './db/schema.ts';

const tagColumns = { id: ipTags.id, name: ipTags.name, color: ipTags.color };

export const listTags = (db: Db): IpTag[] =>
  db.select(tagColumns).from(ipTags).orderBy(sql`lower(${ipTags.name})`).all();

// Every note, by the address as allowKey writes it
export function listNotes(db: Db) {
  const notes = new Map<string, AllowNote>(
    db
      .select()
      .from(ipNotes)
      .all()
      .map((n) => [n.entry, { comment: n.comment, tags: [] }]),
  );
  const tagged = db
    .select({ entry: ipNoteTags.entry, tag: tagColumns })
    .from(ipNoteTags)
    .innerJoin(ipTags, eq(ipTags.id, ipNoteTags.tagId))
    .orderBy(sql`lower(${ipTags.name})`)
    .all();
  for (const { entry, tag } of tagged) notes.get(entry)?.tags.push(tag);
  return notes;
}

// Replaces the whole note of an address; an empty one is forgotten
export function setNote(db: Db, caller: Caller, { entry, comment, tagIds }: IpNoteBody) {
  const key = allowKey(entry);
  const wanted = new Set(tagIds);
  const tags = listTags(db).filter((tag) => wanted.has(tag.id));
  if (tags.length < wanted.size) throw new AppError('NOT_FOUND', 'Unknown tag');
  db.transaction((tx) => {
    tx.delete(ipNotes).where(eq(ipNotes.entry, key)).run();
    if (!comment && tags.length === 0) return;
    tx.insert(ipNotes)
      .values({ entry: key, comment, updatedBy: caller.principal?.name ?? 'system' })
      .run();
    for (const { id } of tags) tx.insert(ipNoteTags).values({ entry: key, tagId: id }).run();
  });
  const detail = [comment, ...tags.map((tag) => `#${tag.name}`)].filter(Boolean).join(' ');
  recordAudit(db, caller, { action: 'ip.note', ok: true, target: key, detail });
}

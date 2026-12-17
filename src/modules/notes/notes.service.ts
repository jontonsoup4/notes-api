import { or } from '@prisma/orm-sqlite/orm-client';
import type { Transaction } from '../../config/db.js';
import { ApiError, forbidden, notFound } from '../../utils/errors.js';
import { type TeamScope, withMembership } from '../teams/access.js';
import type { NoteInput, NotePatch, NoteQuery } from './notes.schema.js';

export function createNote(scope: TeamScope, { title, content }: NoteInput) {
  return withMembership(scope, (tx) =>
    tx.orm.Note.create({ teamId: scope.teamId, authorId: scope.userId, title, content }),
  );
}

export function listNotes(scope: TeamScope, { page, limit, search }: NoteQuery) {
  return withMembership(scope, async (tx) => {
    const notes = tx.orm.Note.where({ teamId: scope.teamId });
    const pattern = `%${search}%`;
    const matches = search
      ? notes.where((note) => or(note.title.like(pattern), note.content.like(pattern)))
      : notes;

    const { total } = await matches.aggregate((aggregate) => ({ total: aggregate.count() }));
    const data = await matches
      .orderBy([(note) => note.updatedAt.desc(), (note) => note.id.asc()])
      .offset((page - 1) * limit)
      .limit(limit)
      .all();
    return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  });
}

async function findNote(tx: Transaction, teamId: string, id: string) {
  const note = await tx.orm.Note.where({ id, teamId }).first();
  if (!note) throw notFound();
  return note;
}

export function getNote(scope: TeamScope, id: string) {
  return withMembership(scope, (tx) => findNote(tx, scope.teamId, id));
}

function versionConflict() {
  return new ApiError(
    409,
    'VERSION_CONFLICT',
    'The note has changed. Read the latest version before retrying.',
  );
}

export function editNote(scope: TeamScope, id: string, { version, ...changes }: NotePatch) {
  return withMembership(scope, async (tx) => {
    const note = await tx.orm.Note.where({ id, teamId: scope.teamId, version }).update({
      ...changes,
      version: version + 1,
    });
    if (!note) {
      await findNote(tx, scope.teamId, id);
      throw versionConflict();
    }
    return note;
  });
}

export function deleteNote(scope: TeamScope, id: string, version: number) {
  return withMembership(scope, async (tx, role) => {
    const note = await findNote(tx, scope.teamId, id);
    if (role !== 'OWNER' && note.authorId !== scope.userId) throw forbidden();
    const deleted = await tx.orm.Note.where({ id, teamId: scope.teamId, version }).delete();
    if (!deleted) throw versionConflict();
  });
}

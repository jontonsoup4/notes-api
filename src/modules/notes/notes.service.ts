import { or } from '@prisma/orm-sqlite/orm-client';
import type { Transaction } from '../../config/db.js';
import { ApiError, forbidden, notFound } from '../../utils/errors.js';
import { type TeamScope, withMembership } from '../teams/access.js';
import type { NoteInput, NotePatch, NoteQuery, PageQuery } from './notes.schema.js';
import { trashCutoff } from './trash.js';

const historyLimit = 100;

export function createNote(scope: TeamScope, { title, content }: NoteInput) {
  return withMembership(scope, (tx) =>
    tx.orm.Note.create({ teamId: scope.teamId, authorId: scope.userId, title, content }),
  );
}

export function listNotes(scope: TeamScope, { page, limit, search, deleted }: NoteQuery) {
  return withMembership(scope, async (tx, role) => {
    const cutoff = trashCutoff();
    let notes = tx.orm.Note.where({ teamId: scope.teamId }).where((note) =>
      deleted ? note.deletedAt.gt(cutoff) : note.deletedAt.isNull(),
    );
    if (deleted && role !== 'OWNER') notes = notes.where({ authorId: scope.userId });
    if (search) {
      const pattern = `%${search}%`;
      notes = notes.where((note) => or(note.title.like(pattern), note.content.like(pattern)));
    }
    const { total } = await notes.aggregate((aggregate) => ({ total: aggregate.count() }));
    const data = await notes
      .orderBy([(note) => note.updatedAt.desc(), (note) => note.id.asc()])
      .offset((page - 1) * limit)
      .limit(limit)
      .all();
    return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  });
}

async function findNote(
  tx: Transaction,
  scope: TeamScope,
  id: string,
  historyRole?: 'OWNER' | 'MEMBER',
) {
  const note = await tx.orm.Note.where({ id, teamId: scope.teamId }).first();
  if (!note) throw notFound();
  // Deleted notes are accessible only through history, to the owner or original author.
  if (
    note.deletedAt &&
    (!historyRole ||
      note.deletedAt <= trashCutoff() ||
      (historyRole !== 'OWNER' && note.authorId !== scope.userId))
  ) {
    throw notFound();
  }
  return note;
}

export function getNote(scope: TeamScope, id: string) {
  return withMembership(scope, (tx) => findNote(tx, scope, id));
}

export function listRevisions(scope: TeamScope, id: string, { page, limit }: PageQuery) {
  return withMembership(scope, async (tx, role) => {
    const note = await findNote(tx, scope, id, role);
    const history = tx.orm.NoteRevision.where({ noteId: note.id });
    const { total } = await history.aggregate((aggregate) => ({ total: aggregate.count() }));
    const data = await history
      .orderBy((revision) => revision.version.desc())
      .offset((page - 1) * limit)
      .limit(limit)
      .all();
    return {
      data,
      currentVersion: note.version,
      current: { title: note.title, content: note.content, deletedAt: note.deletedAt },
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  });
}

async function saveVersion(
  tx: Transaction,
  scope: TeamScope,
  note: Awaited<ReturnType<typeof findNote>>,
  version: number,
  changes: Partial<NoteInput> & { deletedAt?: Date | null },
) {
  // A stale version must still conflict, even if the text happens to match.
  if (
    version === note.version &&
    !note.deletedAt &&
    !changes.deletedAt &&
    (changes.title ?? note.title) === note.title &&
    (changes.content ?? note.content) === note.content
  ) {
    return note;
  }

  const updated = await tx.orm.Note.where({ id: note.id, teamId: scope.teamId, version }).update({
    ...changes,
    version: version + 1,
  });
  if (!updated) {
    throw new ApiError(
      409,
      'VERSION_CONFLICT',
      'The note has changed. Read the latest version before retrying.',
    );
  }
  // The conditional write and snapshot commit together. Deletion already saved the last active text.
  if (!note.deletedAt) {
    await tx.orm.NoteRevision.create({
      noteId: note.id,
      version: note.version,
      title: note.title,
      content: note.content,
      archivedById: scope.userId,
    });
    if (version > historyLimit) {
      // Deleted states leave gaps, so count snapshots rather than subtracting versions.
      const [expired] = await tx.orm.NoteRevision.where({ noteId: note.id })
        .select('version')
        .orderBy((revision) => revision.version.desc())
        .offset(historyLimit)
        .limit(1)
        .all();
      if (expired) {
        await tx.orm.NoteRevision.where({ noteId: note.id })
          .where((revision) => revision.version.lte(expired.version))
          .deleteAndCount();
      }
    }
  }
  return updated;
}

export function editNote(scope: TeamScope, id: string, { version, ...changes }: NotePatch) {
  return withMembership(scope, async (tx) => {
    const note = await findNote(tx, scope, id);
    return saveVersion(tx, scope, note, version, changes);
  });
}

export function deleteNote(scope: TeamScope, id: string, version: number) {
  return withMembership(scope, async (tx, role) => {
    const note = await findNote(tx, scope, id);
    if (role !== 'OWNER' && note.authorId !== scope.userId) throw forbidden();
    await saveVersion(tx, scope, note, version, { deletedAt: new Date() });
  });
}

export function restoreNote(scope: TeamScope, id: string, revision: number, version: number) {
  return withMembership(scope, async (tx, role) => {
    const note = await findNote(tx, scope, id, role);
    const snapshot = await tx.orm.NoteRevision.where({
      noteId: note.id,
      version: revision,
    }).first();
    if (!snapshot) throw notFound();
    return saveVersion(tx, scope, note, version, {
      title: snapshot.title,
      content: snapshot.content,
      deletedAt: null,
    });
  });
}

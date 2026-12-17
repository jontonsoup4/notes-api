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
    const current = { title: note.title, content: note.content, deletedAt: note.deletedAt };
    if (note.deletedAt) {
      // Only the latest saved text is available until the note is active again.
      return {
        data: [],
        currentVersion: note.version,
        current,
        pagination: { page, limit, total: 0, totalPages: 0 },
      };
    }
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
      current,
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
  const textChanged =
    (changes.title ?? note.title) !== note.title ||
    (changes.content ?? note.content) !== note.content;
  // A stale version must still conflict, even if the text happens to match.
  if (version === note.version && !textChanged && changes.deletedAt === undefined) {
    return note;
  }

  const updated = await tx.orm.Note.where({ id: note.id, teamId: scope.teamId, version })
    .where((row) => (note.deletedAt ? row.deletedAt.eq(note.deletedAt) : row.deletedAt.isNull()))
    .update({
      ...changes,
      ...(textChanged ? { version: version + 1 } : {}),
    });
  if (!updated) {
    throw new ApiError(
      409,
      'VERSION_CONFLICT',
      'The note has changed. Read the latest version before retrying.',
    );
  }
  // Trash and recovery keep the current text on the note, outside the snapshot limit.
  if (textChanged) {
    await tx.orm.NoteRevision.create({
      noteId: note.id,
      version: note.version,
      title: note.title,
      content: note.content,
      archivedById: scope.userId,
    });
    if (version > historyLimit) {
      // Older databases can have version gaps, so count snapshots.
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
    if (note.deletedAt) {
      if (revision !== note.version) {
        throw new ApiError(
          409,
          'VERSION_CONFLICT',
          'Recover the latest version from trash before restoring an earlier revision.',
        );
      }
      return saveVersion(tx, scope, note, version, { deletedAt: null });
    }
    const snapshot = await tx.orm.NoteRevision.where({
      noteId: note.id,
      version: revision,
    }).first();
    if (!snapshot) throw notFound();
    return saveVersion(tx, scope, note, version, {
      title: snapshot.title,
      content: snapshot.content,
    });
  });
}

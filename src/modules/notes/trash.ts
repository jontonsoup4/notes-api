import { db } from '../../config/db.js';
import { forbidden } from '../../utils/errors.js';
import { type TeamScope, withMembership } from '../teams/access.js';

const retentionMs = 30 * 24 * 60 * 60 * 1000;
const cleanupIntervalMs = 60 * 60 * 1000;

export function trashCutoff() {
  return new Date(Date.now() - retentionMs);
}

// Both deletion paths rely on NoteRevision.noteId's ON DELETE CASCADE.
// Filter in the DELETE itself so a note restored before the write survives.
export function emptyTrash(scope: TeamScope) {
  return withMembership(scope, async (tx, role) => {
    if (role !== 'OWNER') throw forbidden();
    await tx.orm.Note.where({ teamId: scope.teamId })
      .where((note) => note.deletedAt.isNotNull())
      .deleteAndCount();
  });
}

export async function purgeExpiredNotes() {
  const cutoff = trashCutoff();
  await db.orm.Note.where((note) => note.deletedAt.lte(cutoff)).deleteAndCount();
}

export function startTrashCleanup() {
  let running: Promise<void> | undefined;
  function sweep() {
    if (running) return;
    running = purgeExpiredNotes()
      .catch(() => console.error('Trash cleanup failed. Will retry in one hour.'))
      .finally(() => {
        running = undefined;
      });
  }
  sweep();
  const timer = setInterval(sweep, cleanupIntervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}

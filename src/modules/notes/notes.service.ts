import type { Prisma } from '@prisma/client';
import { forbidden, notFound } from '../../utils/errors';
import { type TeamScope, withMembership } from '../teams/access';
import type { NoteInput, NoteQuery } from './notes.schema';

export function createNote(scope: TeamScope, { title, content }: NoteInput) {
  return withMembership(scope, (tx) =>
    tx.note.create({
      data: { teamId: scope.teamId, authorId: scope.userId, title, content },
    }),
  );
}

export function listNotes(scope: TeamScope, { page, limit, search }: NoteQuery) {
  return withMembership(scope, async (tx) => {
    const where: Prisma.NoteWhereInput = { teamId: scope.teamId };
    if (search) {
      where.OR = [{ title: { contains: search } }, { content: { contains: search } }];
    }

    const total = await tx.note.count({ where });
    const data = await tx.note.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    });
    return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  });
}

async function findNote(tx: Prisma.TransactionClient, teamId: string, id: string) {
  const note = await tx.note.findUnique({ where: { id, teamId } });
  if (!note) throw notFound();
  return note;
}

export function getNote(scope: TeamScope, id: string) {
  return withMembership(scope, (tx) => findNote(tx, scope.teamId, id));
}

export function editNote(scope: TeamScope, id: string, { title, content }: Partial<NoteInput>) {
  return withMembership(scope, async (tx) => {
    await findNote(tx, scope.teamId, id);
    return tx.note.update({ where: { id, teamId: scope.teamId }, data: { title, content } });
  });
}

export function deleteNote(scope: TeamScope, id: string) {
  return withMembership(scope, async (tx, role) => {
    const note = await findNote(tx, scope.teamId, id);
    if (role !== 'OWNER' && note.authorId !== scope.userId) throw forbidden();
    await tx.note.delete({ where: { id, teamId: scope.teamId } });
  });
}

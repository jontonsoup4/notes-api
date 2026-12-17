import { db } from '../../config/db';
import { forbidden, notFound } from '../../utils/errors';
import { publicUser } from '../auth/auth.service';
import { type TeamScope, withMembership } from './access';

const memberFields = { role: true, createdAt: true, user: { select: publicUser } };

export function createTeam(userId: string, name: string) {
  // A Prisma nested write commits both rows atomically.
  return db.team.create({
    data: { name, members: { create: { userId, role: 'OWNER' } } },
  });
}

export function listTeams(userId: string) {
  return db.team.findMany({
    where: { members: { some: { userId } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
}

export function getTeam(scope: TeamScope) {
  return withMembership(scope, (tx) => tx.team.findUniqueOrThrow({ where: { id: scope.teamId } }));
}

export function listMembers(scope: TeamScope) {
  return withMembership(scope, (tx) =>
    tx.teamMember.findMany({
      where: { teamId: scope.teamId },
      select: memberFields,
      orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
    }),
  );
}

export function addMember(scope: TeamScope, email: string) {
  return withMembership(scope, async (tx, role) => {
    if (role !== 'OWNER') throw forbidden();
    const user = await tx.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) throw notFound();
    return tx.teamMember.create({
      data: { teamId: scope.teamId, userId: user.id },
      select: memberFields,
    });
  });
}

export function removeMember(scope: TeamScope, targetId: string) {
  return withMembership(scope, async (tx, role) => {
    if (role !== 'OWNER' || targetId === scope.userId) throw forbidden();
    const result = await tx.teamMember.deleteMany({
      where: { teamId: scope.teamId, userId: targetId, role: 'MEMBER' },
    });
    if (result.count === 0) throw notFound();
  });
}

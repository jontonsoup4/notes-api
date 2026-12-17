import { db } from '../../config/db.js';
import { forbidden, notFound } from '../../utils/errors.js';
import { publicUser } from '../auth/auth.service.js';
import { type TeamScope, withMembership } from './access.js';

export function createTeam(userId: string, name: string) {
  return db.transaction(async (tx) => {
    const team = await tx.orm.Team.create({ name });
    await tx.orm.TeamMember.create({ teamId: team.id, userId, role: 'OWNER' });
    return team;
  });
}

export function listTeams(userId: string) {
  return db.orm.Team.where((team) => team.members.some((member) => member.userId.eq(userId)))
    .orderBy([(team) => team.name.asc(), (team) => team.id.asc()])
    .all();
}

export function getTeam(scope: TeamScope) {
  return withMembership(scope, (tx) => tx.orm.Team.first({ id: scope.teamId }));
}

export function listMembers(scope: TeamScope) {
  return withMembership(scope, (tx) =>
    tx.orm.TeamMember.where({ teamId: scope.teamId })
      .select('role', 'createdAt')
      .include('user', (user) => user.select(...publicUser))
      .orderBy([(member) => member.createdAt.asc(), (member) => member.userId.asc()])
      .all(),
  );
}

export function addMember(scope: TeamScope, email: string) {
  return withMembership(scope, async (tx, role) => {
    if (role !== 'OWNER') throw forbidden();
    const user = await tx.orm.User.select(...publicUser)
      .where({ email })
      .first();
    if (!user) throw notFound();
    const membership = await tx.orm.TeamMember.select('role', 'createdAt').create({
      teamId: scope.teamId,
      userId: user.id,
    });
    return { ...membership, user };
  });
}

export function removeMember(scope: TeamScope, targetId: string) {
  return withMembership(scope, async (tx, role) => {
    if (role !== 'OWNER' || targetId === scope.userId) throw forbidden();
    const removed = await tx.orm.TeamMember.where({
      teamId: scope.teamId,
      userId: targetId,
      role: 'MEMBER',
    }).delete();
    if (!removed) throw notFound();
  });
}

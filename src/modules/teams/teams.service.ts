import { createHash, randomBytes } from 'node:crypto';
import { or } from '@prisma/orm-sqlite/orm-client';
import { db } from '../../config/db.js';
import { ApiError, forbidden, notFound } from '../../utils/errors.js';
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

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function inviteMember(scope: TeamScope, email: string) {
  return withMembership(scope, async (tx, role) => {
    if (role !== 'OWNER') throw forbidden();
    const existing = await tx.orm.User.select('id')
      .where({ email })
      .where((user) => user.memberships.some((member) => member.teamId.eq(scope.teamId)))
      .first();
    if (existing) throw new ApiError(409, 'CONFLICT', 'Already a team member');

    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    // Replace this recipient's token and clear expired invitations for the team.
    await tx.orm.Invitation.where({ teamId: scope.teamId })
      .where((invite) => or(invite.email.eq(email), invite.expiresAt.lte(new Date())))
      .deleteAndCount();
    await tx.orm.Invitation.create({
      teamId: scope.teamId,
      email,
      tokenHash: hashToken(token),
      expiresAt,
    });
    return { token, expiresAt };
  });
}

export function acceptInvitation(
  teamId: string,
  user: { id: string; email: string; createdAt: Date },
  token: string,
) {
  return db.transaction(async (tx) => {
    // Consume the invitation and grant access atomically, including under concurrent retries.
    const invitation = await tx.orm.Invitation.where({
      teamId,
      email: user.email,
      tokenHash: hashToken(token),
    })
      .where((invite) => invite.expiresAt.gt(new Date()))
      .delete();
    if (!invitation) throw notFound();
    const membership = await tx.orm.TeamMember.select('role', 'createdAt').create({
      teamId,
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

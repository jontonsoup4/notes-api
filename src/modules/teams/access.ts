import type { Prisma, Role } from '@prisma/client';
import { db } from '../../config/db';
import { notFound } from '../../utils/errors';

export interface TeamScope {
  teamId: string;
  userId: string;
}

// Read the caller's role and perform the operation in the same SQLite transaction.
export function withMembership<T>(
  { teamId, userId }: TeamScope,
  operation: (tx: Prisma.TransactionClient, role: Role) => Promise<T>,
) {
  return db.$transaction(async (tx) => {
    const membership = await tx.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId } },
      select: { role: true },
    });
    if (!membership) throw notFound();
    return operation(tx, membership.role);
  });
}

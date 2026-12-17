import { db, type Transaction } from '../../config/db.js';
import type { Models } from '../../config/generated/contract.d.js';
import { notFound } from '../../utils/errors.js';

export interface TeamScope {
  teamId: string;
  userId: string;
}

// Read the caller's role and perform the operation in the same SQLite transaction.
export function withMembership<T>(
  { teamId, userId }: TeamScope,
  operation: (tx: Transaction, role: Models.TeamMember['role']) => PromiseLike<T>,
) {
  return db.transaction(async (tx) => {
    const membership = await tx.orm.TeamMember.select('role').where({ teamId, userId }).first();
    if (!membership) throw notFound();
    return operation(tx, membership.role);
  });
}

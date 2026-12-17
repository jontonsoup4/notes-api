import sqlite, { type SqliteTransactionContext } from '@prisma/orm-sqlite/runtime';
import { contractFromJson } from '@prisma/orm-sqlite/static';
import type { Contract } from './generated/contract.d.js';
import contractJson from './generated/contract.json' with { type: 'json' };
import { databasePath } from './database-path.js';
import { env } from './env.js';

export const db = sqlite({
  contract: contractFromJson<Contract>(contractJson),
  path: databasePath(env.DATABASE_URL),
});
export type Transaction = SqliteTransactionContext<Contract>;

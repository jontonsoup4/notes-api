import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { env } from '../src/config/env.js';
import { databasePath } from '../src/config/database-path.js';
import { team } from './fixtures.js';

const target = databasePath(env.DATABASE_URL);

test.skipIf(process.platform === 'win32')('migration creates a private SQLite file', () => {
  expect(statSync(target).mode & 0o077).toBe(0);
});

test('migrations enforce valid roles and the descending note index', async () => {
  const { id } = await team();
  const database = new DatabaseSync(target);
  try {
    expect(() =>
      database.prepare("UPDATE TeamMember SET role = 'ADMIN' WHERE teamId = ?").run(id),
    ).toThrow(/CHECK constraint/);
    expect(
      database.prepare("PRAGMA index_xinfo('Note_teamId_updatedAt_id_idx')").all(),
    ).toContainEqual(expect.objectContaining({ name: 'updatedAt', desc: 1 }));
  } finally {
    database.close();
  }
});

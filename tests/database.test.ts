import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { db } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { databasePath } from '../src/config/database-path.js';

test('imports a Prisma 6 database once, preserving links, timestamps and constraints', async () => {
  const target = databasePath(env.DATABASE_URL);
  const source = target + '.legacy';
  const legacy = new DatabaseSync(source);
  try {
    legacy.exec(readFileSync('tests/fixtures/prisma6.sql', 'utf8'));
    legacy.exec(`
      INSERT INTO User VALUES ('u', 'owner@example.com', 'hash', 1704067200123, 1704067200123);
      INSERT INTO Team VALUES ('t', 'Team', '2024-01-01 00:00:00', 1704067200123);
      INSERT INTO TeamMember VALUES ('t', 'u', 'OWNER', 1704067200123, 1704067200123);
      INSERT INTO Note VALUES ('n', 't', 'u', 'Draft', 'Text', 1704067200123, 1704067200456);
    `);
  } finally {
    legacy.close();
  }

  const runImport = () =>
    execFileSync(process.execPath, ['--import', 'tsx', 'prisma/import-legacy.ts', source], {
      stdio: 'pipe',
    });
  runImport();
  expect(runImport).toThrow(/destination database must be empty/);
  expect(await db.orm.User.first()).toMatchObject({ passwordHash: 'hash' });
  expect(await db.orm.Team.first()).toMatchObject({ createdAt: new Date('2024-01-01T00:00:00Z') });
  expect(await db.orm.TeamMember.first()).toMatchObject({
    teamId: 't',
    userId: 'u',
    role: 'OWNER',
  });
  expect(await db.orm.Note.first()).toMatchObject({
    teamId: 't',
    authorId: 'u',
    title: 'Draft',
    content: 'Text',
    version: 1,
    deletedAt: null,
    createdAt: new Date(1704067200123),
    updatedAt: new Date(1704067200456),
  });

  const database = new DatabaseSync(target);
  try {
    expect(() => database.exec("UPDATE TeamMember SET role = 'ADMIN'")).toThrow(/CHECK constraint/);
    expect(
      database.prepare("PRAGMA index_xinfo('Note_teamId_updatedAt_id_idx')").all(),
    ).toContainEqual(expect.objectContaining({ name: 'updatedAt', desc: 1 }));
  } finally {
    database.close();
  }
});

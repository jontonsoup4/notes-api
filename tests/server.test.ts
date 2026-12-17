import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:net';
import { expect, test } from 'vitest';
import { databasePath } from '../src/config/database-path.js';
import { env } from '../src/config/env.js';
import { verifyDatabase } from '../src/config/verify-database.js';

function startServer(port: number, url = env.DATABASE_URL) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: { ...process.env, PORT: String(port), DATABASE_URL: url },
    encoding: 'utf8',
    timeout: 10000,
  });
}

test.each(['missing', 'unmigrated'])('a %s database fails startup before listening', (state) => {
  const url = env.DATABASE_URL + '.' + state;
  const path = databasePath(url);
  if (state === 'unmigrated') writeFileSync(path, '');
  const result = startServer(3000, url);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('npm run db:migrate');
  expect(result.stdout).not.toContain('listening');
  expect(existsSync(path)).toBe(state === 'unmigrated');
});

test('the generated contract matches a fresh migration', async () => {
  await expect(verifyDatabase(databasePath(env.DATABASE_URL))).resolves.toBeUndefined();
});

test.each([
  [
    'missing application signature',
    "DELETE FROM prisma_signatures WHERE space = 'app'",
    'Prisma contract signature',
  ],
  [
    'wrong storage hash',
    "UPDATE prisma_signatures SET core_hash = 'old' WHERE space = 'app'",
    'Prisma contract signature',
  ],
  [
    'wrong profile hash',
    "UPDATE prisma_signatures SET profile_hash = 'old' WHERE space = 'app'",
    'Prisma contract signature',
  ],
  ['missing table', 'DROP TABLE NoteRevision', 'Missing table or column in NoteRevision'],
  [
    'missing column',
    'ALTER TABLE Invitation DROP COLUMN expiresAt',
    'Missing table or column in Invitation',
  ],
])('startup rejects a populated database with a %s', async (reason, sql, message) => {
  const url = env.DATABASE_URL + '.' + reason.replaceAll(' ', '-');
  const path = databasePath(url);
  copyFileSync(databasePath(env.DATABASE_URL), path);
  const database = new DatabaseSync(path);
  try {
    database.exec(
      `INSERT INTO Team (id, name, updatedAt) VALUES ('existing', 'Design', CURRENT_TIMESTAMP)`,
    );
    database.exec(sql);
  } finally {
    database.close();
  }
  await expect(verifyDatabase(path)).rejects.toThrow(message);
  const result = startServer(3000, url);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('npm run db:migrate');
  expect(result.stdout).not.toContain('listening');
});

test('an occupied port fails startup without logging success', async () => {
  const occupied = createServer().listen(0, '127.0.0.1');
  try {
    await once(occupied, 'listening');
    const address = occupied.address();
    expect.assert(address && typeof address !== 'string');
    const result = startServer(address.port);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('EADDRINUSE');
    expect(result.stdout).not.toContain('listening');
  } finally {
    occupied.close();
  }
});

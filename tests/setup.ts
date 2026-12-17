import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll } from 'vitest';

// Every test file gets a fresh, migrated database before any application imports.
// Cleanup only ever targets the directory created here, never a configured URL.
const directory = mkdtempSync(join(tmpdir(), 'notes-api-'));
process.env.DATABASE_URL = 'file:' + join(directory, 'test.db');
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.JWT_TTL_SECONDS = '600';
process.env.PORT = '3000';

execFileSync(
  process.execPath,
  [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
  { env: process.env, stdio: 'pipe' },
);

afterAll(async () => {
  const { db } = await import('../src/config/db.js');
  await db.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

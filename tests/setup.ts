import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { afterAll } from 'vitest';

// Every test file gets a fresh, migrated database before any application imports.
// Cleanup only ever targets the directory created here, never a configured URL.
const directory = mkdtempSync(join(tmpdir(), 'notes-api-'));
process.env.DATABASE_URL = 'file:' + join(directory, 'test.db');
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.JWT_TTL_SECONDS = '600';
process.env.PORT = '3000';

const prismaPackage = createRequire(import.meta.url).resolve('prisma/package.json');
const { bin } = JSON.parse(readFileSync(prismaPackage, 'utf8'));
execFileSync(
  process.execPath,
  [join(dirname(prismaPackage), bin.prisma), 'db', 'migrate', '--no-advance-ref'],
  { env: process.env, stdio: 'pipe' },
);

afterAll(async () => {
  const { db } = await import('../src/config/db.js');
  await db.close();
  rmSync(directory, { recursive: true, force: true });
});

import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { expect, test } from 'vitest';
import { databasePath } from '../src/config/database-path.js';
import { env } from '../src/config/env.js';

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

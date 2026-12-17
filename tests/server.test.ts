import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { expect, test } from 'vitest';

test('an occupied port fails startup without logging success', async () => {
  const occupied = createServer().listen(0, '127.0.0.1');
  try {
    await once(occupied, 'listening');
    const address = occupied.address();
    expect.assert(address && typeof address !== 'string');
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
      env: { ...process.env, PORT: String(address.port) },
      encoding: 'utf8',
      timeout: 10000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('EADDRINUSE');
    expect(result.stdout).not.toContain('listening');
  } finally {
    occupied.close();
  }
});

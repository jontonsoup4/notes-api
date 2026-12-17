import { once } from 'node:events';
import { onTestFinished, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { client, type Entry } from '../web/api.js';

export async function browserClient() {
  const server = createApp().listen(0, '127.0.0.1');
  onTestFinished(async () => {
    vi.unstubAllGlobals();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing HTTP port');
  // Supply the browser's origin and tab storage while using real HTTP and SQLite.
  const send = globalThis.fetch;
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    send('http://127.0.0.1:' + address.port + path, init),
  );
  const session = { token: '' };
  vi.stubGlobal('sessionStorage', { getItem: () => session.token });
  const entries: Entry[] = [];
  const call = client((entry) => entries.push(entry));
  return { call, session, entries };
}

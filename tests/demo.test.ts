import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import request from 'supertest';
import { build } from 'vite';
import { expect, test, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { client, keys, type Entry } from '../web/api.js';

test('Express serves the Vite build under /demo/ without intercepting API requests', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'notes-demo-'));
  try {
    await build({ root: 'web', logLevel: 'silent', build: { outDir } });
    const api = request(createApp(outDir));
    const page = await api.get('/demo/').expect(200).expect('Content-Type', /html/);
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    for (const extension of ['js', 'css', 'svg']) {
      const path = page.text.match(new RegExp('"/demo/assets/[^"]+\\.' + extension + '"'))?.[0];
      expect(path).toBeDefined();
      await api
        .get(path!.slice(1, -1))
        .expect(200)
        .expect('Content-Type', extension === 'js' ? /javascript/ : new RegExp(extension));
    }
    await api.get('/api/v1/unknown').expect(404).expect('Content-Type', /json/);
    await api.get('/api/v1/teams').expect(401);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('the browser client exercises every endpoint and masks credentials in the inspector', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing HTTP port');
    // Supply the browser's origin and tab storage while using real HTTP and SQLite.
    const send = globalThis.fetch;
    vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
      send('http://127.0.0.1:' + address.port + path, init),
    );
    let session = '';
    vi.stubGlobal('sessionStorage', { getItem: () => session });
    const entries: Entry[] = [];
    const call = client((entry) => entries.push(entry));
    const password = 'testing-notes-123';
    async function account(email: string) {
      const body = { email, password };
      await call('register', { body });
      return (await call('login', { body })).data.token;
    }
    await call('health');
    const email = 'member@example.com';
    const member = await account(email);
    const owner = await account('owner@example.com');
    session = owner;
    const teamId = (await call('createTeam', { body: { name: 'Demo' } })).data.id;
    await call('teams');
    await call('team', { teamId });
    const { token } = (await call('invite', { teamId, body: { email } })).data;
    session = member;
    await call('join', { teamId, body: { token } });
    const userId = (await call('me')).data.id;
    await call('members', { teamId });
    const note = (await call('create', { teamId, body: { title: 'Test', content: 'First' } })).data;
    const ids = { teamId, noteId: note.id };
    await call('notes', { teamId, query: { search: 'Test' } });
    await call('note', ids);
    const edit = { ...ids, body: { content: 'Second', version: note.version } };
    const edited = (await call('edit', edit)).data;
    await expect(call('edit', edit)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    await call('trash', { ...ids, query: { version: String(edited.version) } });
    const history = await call('revisions', ids);
    const restored = await call('restore', {
      ...ids,
      revision: 1,
      body: { version: history.currentVersion },
    });
    expect(restored.data.content).toBe('First');
    session = owner;
    await call('remove', { teamId, userId });
    expect(entries.at(-1)).toMatchObject({ status: 204, response: 'No content' });
    const successful = entries.filter((entry) => entry.status >= 200 && entry.status < 300);
    expect(new Set(successful.map((entry) => entry.key))).toEqual(new Set(keys));
    for (const secret of [password, member, owner, token])
      expect(JSON.stringify(entries)).not.toContain(secret);
  } finally {
    vi.unstubAllGlobals();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

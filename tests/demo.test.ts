import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserClient } from './browser-client.js';
import request from 'supertest';
import { build } from 'vite';
import { expect, test, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { team, member } from './fixtures.js';
import { loadHistory, restoreFromHistory } from '../web/history.js';
import { keys } from '../web/api.js';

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
  const { call, session, entries } = await browserClient();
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
  session.token = owner;
  const teamId = (await call('createTeam', { body: { name: 'Demo' } })).data.id;
  await call('teams');
  await call('team', { teamId });
  const { token } = (await call('invite', { teamId, body: { email } })).data;
  session.token = member;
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
  await call('trash', {
    ...ids,
    query: { version: String(edited.version), trashGeneration: String(edited.trashGeneration) },
  });
  const history = await call('revisions', ids);
  expect(history).toMatchObject({ currentVersion: 2, data: [], current: { content: 'Second' } });
  const approve = vi.fn(() => true);
  const restored = await restoreFromHistory(call, ids, history, history.currentVersion, approve);
  expect(approve).toHaveBeenCalledWith(expect.stringContaining('latest saved version (v2)'));
  expect.assert(restored?.kind === 'restored');
  expect(restored.note).toMatchObject({ content: 'Second', version: 2, deletedAt: null });
  expect((await loadHistory(call, ids)).data).toMatchObject([{ version: 1, content: 'First' }]);
  await call('trash', {
    ...ids,
    query: {
      version: String(restored.note.version),
      trashGeneration: String(restored.note.trashGeneration),
    },
  });
  await expect(call('emptyTrash', { teamId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  session.token = owner;
  await call('emptyTrash', { teamId });
  expect(entries.at(-1)).toMatchObject({ status: 204, response: 'No content' });
  await call('remove', { teamId, userId });
  expect(entries.at(-1)).toMatchObject({ status: 204, response: 'No content' });
  await call('renameTeam', { teamId, body: { name: 'Renamed' } });
  await call('invite', { teamId, body: { email } });
  const pending = await call('invitations', { teamId });
  expect(pending.data[0]?.email).toBe(email);
  await call('revoke', { teamId, body: { email } });
  const reissued = await call('invite', { teamId, body: { email } });
  session.token = member;
  await call('join', { teamId, body: { token: reissued.data.token } });
  session.token = owner;
  await call('transfer', { teamId, body: { userId } });
  await call('leaveTeam', { teamId });
  session.token = member;
  await call('deleteTeam', { teamId, body: { confirmName: 'Renamed' } });
  const successful = entries.filter((entry) => entry.status >= 200 && entry.status < 300);
  expect(new Set(successful.map((entry) => entry.key))).toEqual(new Set(keys));
  for (const secret of [password, member, owner, token, reissued.data.token])
    expect(JSON.stringify(entries)).not.toContain(secret);
});

test('the demo confirms the reviewed version and refreshes on a second edit without retrying', async () => {
  const { call, session, entries } = await browserClient();
  const group = await team();
  const editor = await member(group.id);
  session.token = group.owner.token;
  const original = (
    await call('create', { teamId: group.id, body: { title: 'Plan', content: 'First' } })
  ).data;
  const ids = { teamId: group.id, noteId: original.id };
  session.token = editor.token;
  await call('edit', { ...ids, body: { version: 1, content: 'Second' } });
  session.token = group.owner.token;
  const history = await loadHistory(call, ids);
  expect(history.current).toMatchObject({ title: 'Plan', content: 'Second', deletedAt: null });
  expect(history.currentVersion).toBe(2);
  session.token = editor.token;
  await call('edit', { ...ids, body: { version: 2, content: 'Third' } });
  session.token = group.owner.token;
  const approve = vi.fn(() => true);
  const result = await restoreFromHistory(call, ids, history, 1, approve);
  expect(approve).toHaveBeenCalledWith(expect.stringContaining('over version 2'));
  expect.assert(result?.kind === 'changed');
  expect(result.history.currentVersion).toBe(3);
  expect(result.history.current.content).toBe('Third');
  const requests = () => entries.filter((e) => e.key === 'restore');
  expect(requests()).toHaveLength(1);
  expect(requests()[0]?.status).toBe(409);
  expect(JSON.parse(requests()[0]!.request).body.version).toBe(2);
  await restoreFromHistory(call, ids, result.history, 1, () => false);
  expect(requests()).toHaveLength(1);
  const confirmed = await restoreFromHistory(call, ids, result.history, 1, approve);
  expect(approve).toHaveBeenLastCalledWith(expect.stringContaining('over version 3'));
  expect(confirmed).toMatchObject({ kind: 'restored', note: { version: 4, content: 'First' } });
  expect((await loadHistory(call, ids)).data[0]?.content).toBe('Third');
});

test('the demo asks for fresh confirmation after a second deletion of the same text', async () => {
  const { call, session, entries } = await browserClient();
  const group = await team();
  session.token = group.owner.token;
  const teamId = group.id;
  const note = (await call('create', { teamId, body: { title: 'Plan', content: 'Draft' } })).data;
  const ids = { teamId, noteId: note.id };
  const trash = (trashGeneration: number) =>
    call('trash', { ...ids, query: { version: '1', trashGeneration: String(trashGeneration) } });
  await trash(note.trashGeneration);
  const first = await loadHistory(call, ids);
  const recovery = await restoreFromHistory(call, ids, first, 1, () => true);
  expect.assert(recovery?.kind === 'restored');
  await trash(recovery.note.trashGeneration);
  const stale = await restoreFromHistory(call, ids, first, 1, () => true);
  expect.assert(stale?.kind === 'changed');
  expect(stale.history.currentVersion).toBe(first.currentVersion);
  expect(stale.history.current.trashGeneration).not.toBe(first.current.trashGeneration);
  expect(entries.filter((e) => e.key === 'restore').map((e) => e.status)).toEqual([200, 409]);
  const confirmed = await restoreFromHistory(call, ids, stale.history, 1, () => true);
  expect(confirmed).toMatchObject({ kind: 'restored', note: { version: 1, deletedAt: null } });
});

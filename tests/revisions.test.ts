import { expect, test } from 'vitest';
import { db } from '../src/config/db.js';
import { api, member, team } from './fixtures.js';

const bearer = { type: 'bearer' } as const;
const draft = { title: 'Plan', content: '  Keep my text.\n' };

async function setup() {
  const group = await team();
  const author = await member(group.id);
  const editor = await member(group.id);
  const created = await api.post(group.notes).auth(author.token, bearer).send(draft).expect(201);
  const note = created.body.data;
  const url = group.notes + '/' + note.id;
  const history = url + '/revisions';
  const restore = (token: string, revision: number, version: number, trashGeneration = 1) =>
    api
      .post(history + '/' + revision + '/restore')
      .auth(token, bearer)
      .send({ version, trashGeneration });
  return { ...group, author, editor, note, url, history, restore };
}

test('a member can recover overwritten text without destroying intervening edits', async () => {
  const { url, note, author, editor, history, restore } = await setup();
  const list = (page = 1) =>
    api.get(history).query({ page, limit: 1 }).auth(author.token, bearer).expect(200);
  expect((await list()).body.data).toEqual([]);
  await api
    .patch(url)
    .auth(editor.token, bearer)
    .send({ version: 1, title: 'Replacement', content: '' })
    .expect(200);
  const first = (await list()).body;
  expect(first.currentVersion).toBe(2);
  expect(first.data).toEqual([
    {
      ...draft,
      noteId: note.id,
      version: 1,
      archivedAt: expect.any(String),
      archivedById: editor.id,
    },
  ]);
  await restore(author.token, 1, 1).expect(409);
  await restore(author.token, 99, 2).expect(404);
  const recovered = await restore(author.token, 1, 2).expect(200);
  expect(recovered.body.data).toMatchObject({
    ...draft,
    version: 3,
    authorId: author.id,
    id: note.id,
  });
  const second = (await list()).body;
  expect(second.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
  expect(second.data[0]).toMatchObject({
    version: 2,
    content: '',
    title: 'Replacement',
    archivedById: author.id,
  });
  expect((await list(2)).body.data).toEqual(first.data);
  await restore(editor.token, 2, 3).expect(200);
  await api.get(history).auth(editor.token, bearer).query({ limit: 0 }).expect(400);
  await api
    .post(history + '/1/restore')
    .auth(editor.token, bearer)
    .send({})
    .expect(400);
});

test('deleted notes leave active search and can be recovered only by the author or owner', async () => {
  const { url, notes, editor, author, owner, history, restore, note } = await setup();
  await api
    .delete(url)
    .query({ version: 1, trashGeneration: 1 })
    .auth(owner.token, bearer)
    .expect(204);
  await api.get(url).auth(author.token, bearer).expect(404);
  await api.patch(url).auth(owner.token, bearer).send({ version: 1, title: 'Hidden' }).expect(404);
  const search = async (token: string, deleted: boolean) =>
    (await api.get(notes).auth(token, bearer).query({ search: 'Plan', deleted }).expect(200)).body;
  expect((await search(owner.token, false)).pagination.total).toBe(0);
  expect((await search(editor.token, true)).pagination.total).toBe(0);
  await api.get(history).auth(editor.token, bearer).expect(404);
  await restore(editor.token, 1, 1).expect(404);
  for (const actor of [author, owner]) {
    const trash = await search(actor.token, true);
    expect(trash.data).toMatchObject([{ id: note.id, version: 1, deletedAt: expect.any(String) }]);
    const deleted = await api.get(history).auth(actor.token, bearer).expect(200);
    expect(deleted.body).toMatchObject({ currentVersion: 1, current: draft, data: [] });
  }
  await restore(author.token, 1, 2, 2).expect(409);
  const restored = await restore(author.token, 1, 1, 2).expect(200);
  expect(restored.body.data).toMatchObject({ ...draft, deletedAt: null, version: 1 });
  expect((await search(owner.token, true)).pagination.total).toBe(0);
  await api.get(url).auth(editor.token, bearer).expect(200, restored.body);
  await api
    .delete(url)
    .query({ version: 1, trashGeneration: restored.body.data.trashGeneration })
    .auth(author.token, bearer)
    .expect(204);
  const again = await restore(owner.token, 1, 1, 4).expect(200);
  expect(again.body.data).toMatchObject({ ...draft, deletedAt: null, version: 1 });
  const edit = await api
    .patch(url)
    .auth(editor.token, bearer)
    .send({ version: 1, title: 'Next' })
    .expect(200);
  expect(edit.body.data.version).toBe(2);
  const after = await api.get(history).auth(owner.token, bearer).expect(200);
  expect(after.body.data).toMatchObject([{ ...draft, version: 1 }]);
});

test('trash only recovers the latest text, then an active note can restore older revisions', async () => {
  const { url, history, author, editor, owner, restore } = await setup();
  const edit = await api
    .patch(url)
    .auth(editor.token, bearer)
    .send({ version: 1, title: 'Latest', content: 'Second' })
    .expect(200);
  const before = await api.get(history).auth(author.token, bearer).expect(200);
  await api
    .delete(url)
    .query({ version: 2, trashGeneration: 1 })
    .auth(owner.token, bearer)
    .expect(204);
  for (const actor of [owner, author]) {
    const preview = await api.get(history).auth(actor.token, bearer).expect(200);
    expect(preview.body).toMatchObject({
      currentVersion: 2,
      current: { title: 'Latest', content: 'Second' },
      data: [],
      pagination: { total: 0 },
    });
    await restore(actor.token, 1, 2, 2).expect(409);
  }
  await restore(author.token, 2, 1, 2).expect(409);
  await api.get(url).auth(owner.token, bearer).expect(404);
  const recovered = await restore(author.token, 2, 2, 2).expect(200);
  expect(recovered.body.data).toEqual({
    ...edit.body.data,
    trashGeneration: 3,
    updatedAt: expect.any(String),
  });
  await api
    .get(history)
    .auth(editor.token, bearer)
    .expect(200, { ...before.body, current: { ...before.body.current, trashGeneration: 3 } });
  const old = await restore(editor.token, 1, 2, 3).expect(200);
  expect(old.body.data).toMatchObject({ ...draft, version: 3, deletedAt: null });
  const after = await api.get(history).auth(editor.token, bearer).expect(200);
  expect(after.body.data).toMatchObject([
    { version: 2, content: 'Second' },
    { version: 1, ...draft },
  ]);
});

test('history and restoration require current membership and the correct team path', async () => {
  const { url, history, members, owner, editor, note, restore } = await setup();
  await api
    .patch(url)
    .auth(editor.token, bearer)
    .send({ version: 1, title: 'Changed' })
    .expect(200);
  const other = await team();
  await db.orm.TeamMember.create({ teamId: other.id, userId: editor.id });
  const wrong = other.notes + '/' + note.id + '/revisions';
  await api.get(wrong).auth(editor.token, bearer).expect(404);
  await api
    .post(wrong + '/1/restore')
    .auth(editor.token, bearer)
    .send({ version: 2, trashGeneration: 1 })
    .expect(404);
  await api
    .delete(members + '/' + editor.id)
    .auth(owner.token, bearer)
    .expect(204);
  await api.get(history).auth(editor.token, bearer).expect(404);
  await restore(editor.token, 1, 2).expect(404);
  const current = await api.get(url).auth(owner.token, bearer).expect(200);
  expect(current.body.data).toMatchObject({ version: 2, title: 'Changed' });
  await restore(owner.token, 1, 2).expect(200);
});

test('a failed snapshot rolls back the note update and version increment', async () => {
  const { note, url, owner } = await setup();
  // Force the history primary key to reject the snapshot after the conditional write.
  await db.orm.NoteRevision.create({
    noteId: note.id,
    version: 1,
    ...draft,
    archivedById: owner.id,
  });
  await api
    .patch(url)
    .auth(owner.token, bearer)
    .send({ version: 1, content: 'uncommitted' })
    .expect(409);
  await api.get(url).auth(owner.token, bearer).expect(200, { data: note });
});

test('edit, delete and restore reject unsafe increments without changing the note or history', async () => {
  const { url, owner, history, restore } = await setup();
  const edited = await api
    .patch(url)
    .auth(owner.token, bearer)
    .send({ version: 1, title: 'Current' })
    .expect(200);
  const before = await api.get(history).auth(owner.token, bearer).expect(200);
  for (const [version, status] of [
    [Number.MAX_SAFE_INTEGER - 1, 409],
    [Number.MAX_SAFE_INTEGER, 400],
    [Number.MAX_SAFE_INTEGER + 1, 400],
  ] as const) {
    await api
      .patch(url)
      .auth(owner.token, bearer)
      .send({ version, title: 'Invalid' })
      .expect(status);
    await api
      .delete(url)
      .auth(owner.token, bearer)
      .query({ version, trashGeneration: 1 })
      .expect(status);
    await restore(owner.token, 1, version).expect(status);
  }
  await api.get(url).auth(owner.token, bearer).expect(200, edited.body);
  await api.get(history).auth(owner.token, bearer).expect(200, before.body);
});

test('unchanged edits and active restores preserve timestamps and history while stale saves conflict', async () => {
  const { url, history, restore, author, note } = await setup();
  const patch = (body: object) => api.patch(url).auth(author.token, bearer).send(body);
  for (const fields of [{ title: '  Plan  ' }, { content: draft.content }, draft]) {
    await patch({ version: 1, ...fields }).expect(200, { data: note });
  }
  expect((await api.get(history).auth(author.token, bearer)).body.data).toEqual([]);
  await patch({ version: 1, content: '' }).expect(200);
  const original = await restore(author.token, 1, 2).expect(200);
  const before = await api.get(history).auth(author.token, bearer).expect(200);
  await restore(author.token, 1, 3).expect(200, original.body);
  await patch({ version: 1, ...draft }).expect(409);
  await restore(author.token, 1, 2).expect(409);
  await restore(author.token, 1, 3, 2).expect(409);
  await api.get(history).auth(author.token, bearer).expect(200, before.body);
});

test('trash and recovery preserve all 100 snapshots without evicting the oldest', async () => {
  const { url, history, restore, author, notes } = await setup();
  const other = await api.post(notes).auth(author.token, bearer).send(draft).expect(201);
  const otherUrl = notes + '/' + other.body.data.id;
  await api
    .patch(otherUrl)
    .auth(author.token, bearer)
    .send({ version: 1, title: 'Separate' })
    .expect(200);
  for (let version = 1; version <= 100; version++) {
    await api
      .patch(url)
      .auth(author.token, bearer)
      .send({ version, title: 'Draft ' + version })
      .expect(200);
  }
  const list = async () =>
    (await api.get(history).query({ limit: 100 }).auth(author.token, bearer).expect(200)).body;
  const full = await list();
  expect(full.data).toHaveLength(100);
  expect(full.data.at(-1).version).toBe(1);
  await api
    .delete(url)
    .query({ version: 101, trashGeneration: 1 })
    .auth(author.token, bearer)
    .expect(204);
  await restore(author.token, 101, 101, 2).expect(200);
  expect(await list()).toEqual({ ...full, current: { ...full.current, trashGeneration: 3 } });
  // The oldest snapshot can still be used as the source of the edit that expires it.
  await restore(author.token, 1, 101, 3).expect(200);
  const trimmed = await list();
  expect(trimmed.pagination.total).toBe(100);
  expect(trimmed.data[0].version).toBe(101);
  expect(trimmed.data.at(-1).version).toBe(2);
  await restore(author.token, 1, 102, 3).expect(404);
  const separate = await api
    .get(otherUrl + '/revisions')
    .auth(author.token, bearer)
    .expect(200);
  expect(separate.body.data).toHaveLength(1);
});

test('write throttling is per user across teams and leaves reads available', async () => {
  const { url, history, author, owner } = await setup();
  // Creating the note used the first request in this user's window.
  for (let i = 1; i < 120; i++) {
    await api
      .patch(url)
      .auth(author.token, bearer)
      .send({ version: 1, title: draft.title })
      .expect(200);
  }
  const limited = await api
    .post('/api/v1/teams')
    .auth(author.token, bearer)
    .send({ name: 'Another' })
    .expect(429)
    .expect('Retry-After', /\d+/);
  expect(limited.body.error.code).toBe('RATE_LIMITED');
  await api
    .delete(url)
    .auth(author.token, bearer)
    .query({ version: 1, trashGeneration: 1 })
    .expect(429);
  await api.get(history).auth(author.token, bearer).expect(200);
  await api.patch(url).auth(owner.token, bearer).send({ version: 1, title: 'Allowed' }).expect(200);
});

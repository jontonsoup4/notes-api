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
  const restore = (token: string, revision: number, version: number) =>
    api
      .post(history + '/' + revision + '/restore')
      .auth(token, bearer)
      .send({ version });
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
  await api.delete(url).query({ version: 1 }).auth(owner.token, bearer).expect(204);
  await api.get(url).auth(author.token, bearer).expect(404);
  await api.patch(url).auth(owner.token, bearer).send({ version: 2, title: 'Hidden' }).expect(404);
  const search = async (token: string, deleted: boolean) =>
    (await api.get(notes).auth(token, bearer).query({ search: 'Plan', deleted }).expect(200)).body;
  expect((await search(owner.token, false)).pagination.total).toBe(0);
  expect((await search(editor.token, true)).pagination.total).toBe(0);
  await api.get(history).auth(editor.token, bearer).expect(404);
  await restore(editor.token, 1, 2).expect(404);
  for (const actor of [author, owner]) {
    const trash = await search(actor.token, true);
    expect(trash.data).toMatchObject([{ id: note.id, version: 2, deletedAt: expect.any(String) }]);
    await api.get(history).auth(actor.token, bearer).expect(200);
  }
  await restore(author.token, 1, 1).expect(409);
  const restored = await restore(author.token, 1, 2).expect(200);
  expect(restored.body.data).toMatchObject({ ...draft, deletedAt: null, version: 3 });
  expect((await search(owner.token, true)).pagination.total).toBe(0);
  await api.get(url).auth(editor.token, bearer).expect(200, restored.body);
  await api.delete(url).query({ version: 3 }).auth(author.token, bearer).expect(204);
  await restore(owner.token, 3, 4).expect(200);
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
    .send({ version: 2 })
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
    await api.delete(url).auth(owner.token, bearer).query({ version }).expect(status);
    await restore(owner.token, 1, version).expect(status);
  }
  await api.get(url).auth(owner.token, bearer).expect(200, edited.body);
  await api.get(history).auth(owner.token, bearer).expect(200, before.body);
});

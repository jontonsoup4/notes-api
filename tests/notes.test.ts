import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { db } from '../src/config/db.js';
import { api, member, team } from './fixtures.js';

const bearer = { type: 'bearer' } as const;
const draft = { title: 'Planning', content: 'First draft' };

test('member creates, reads, edits and deletes a note with server-assigned identity', async () => {
  const { id, notes } = await team();
  const actor = await member(id);
  const created = await api.post(notes).auth(actor.token, bearer).send(draft).expect(201);
  const note = created.body.data;
  expect(note).toEqual({
    ...draft,
    id: expect.any(String),
    teamId: id,
    authorId: actor.id,
    version: 1,
    deletedAt: null,
    trashGeneration: 1,
    createdAt: expect.any(String),
    updatedAt: expect.any(String),
  });
  const path = notes + '/' + note.id;
  await api.get(path).auth(actor.token, bearer).expect(200, created.body);
  await api
    .get(notes)
    .auth(actor.token, bearer)
    .expect(200, {
      data: [note],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });
  const edited = await api
    .patch(path)
    .auth(actor.token, bearer)
    .send({ version: 1, title: '  Final ' })
    .expect(200);
  expect(edited.body.data).toEqual({
    ...note,
    version: 2,
    title: 'Final',
    updatedAt: expect.any(String),
  });
  await api
    .delete(path)
    .query({ version: 2, trashGeneration: 1 })
    .auth(actor.token, bearer)
    .expect(204, '');
  await api.get(path).auth(actor.token, bearer).expect(404);
});

test('editing another member’s note preserves authorship and deletion rights', async () => {
  const { id, owner, notes } = await team();
  const author = await member(id);
  const editor = await member(id);
  const created = await api.post(notes).auth(author.token, bearer).send(draft).expect(201);
  const path = notes + '/' + created.body.data.id;
  const edited = await api
    .patch(path)
    .auth(editor.token, bearer)
    .send({ version: 1, content: '' })
    .expect(200);
  expect(edited.body.data).toMatchObject({ authorId: author.id, content: '', title: draft.title });
  await api
    .delete(path)
    .query({ version: 2, trashGeneration: 1 })
    .auth(editor.token, bearer)
    .expect(403);
  await api.get(path).auth(author.token, bearer).expect(200, edited.body);
  await api
    .delete(path)
    .query({ version: 2, trashGeneration: 1 })
    .auth(owner.token, bearer)
    .expect(204, '');
});

test('search matches title or content and paginates by descending update time with UUID ties', async () => {
  const { id, owner, notes } = await team();
  const matching = [
    { title: 'Meeting', content: 'one' },
    { title: 'Agenda', content: 'MEETING' },
    { title: 'Meeting minutes', content: 'two' },
  ];
  const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
  for (const [index, input] of [...matching, draft].entries()) {
    await db.orm.Note.create({
      ...input,
      id: ids[index] ?? randomUUID(),
      teamId: id,
      authorId: owner.id,
      updatedAt: new Date(index >= 2 ? '2025-05-02' : '2025-05-01'),
    });
  }
  const page = (n: number) =>
    api
      .get(notes)
      .auth(owner.token, bearer)
      .query({ search: 'meeting', page: n, limit: 2 })
      .expect(200);
  const first = await page(1);
  expect(first.body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
  expect(first.body.data.map((note: { id: string }) => note.id)).toEqual([ids[2], ids[0]]);
  expect((await page(2)).body.data).toEqual([expect.objectContaining({ id: ids[1] })]);
  expect((await page(3)).body.data).toEqual([]);
  await api
    .get(notes)
    .auth(owner.token, bearer)
    .query({ search: 'absent' })
    .expect(200, {
      data: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
});

test.each([
  'page=0',
  'page=1.5',
  'page=1e2',
  'limit=101',
  'limit=-1',
  'search=',
  'search=one%00two',
  'limit=5&limit=6',
  'teamId=other',
])('rejects invalid query %s', async (query) => {
  const { notes, owner } = await team();
  await api
    .get(notes + '?' + query)
    .auth(owner.token, bearer)
    .expect(400);
});

test.each([
  { title: '   ' },
  { title: '\ud800' },
  { content: 'before\0after' },
  { title: 'x'.repeat(201) },
  { content: 'x'.repeat(50001) },
  { trashGeneration: 5 },
  { authorId: randomUUID() },
  { teamId: randomUUID() },
  { updatedAt: new Date().toISOString() },
])('rejects invalid fields on create and update %#', async (invalid) => {
  const { notes, owner } = await team();
  const created = await api.post(notes).auth(owner.token, bearer).send(draft).expect(201);
  await api
    .post(notes)
    .auth(owner.token, bearer)
    .send({ ...draft, ...invalid })
    .expect(400);
  const path = notes + '/' + created.body.data.id;
  await api
    .patch(path)
    .auth(owner.token, bearer)
    .send({ version: 1, ...invalid })
    .expect(400);
  await api.get(path).auth(owner.token, bearer).expect(200, created.body);
});

test('distinguishes empty changes and malformed URLs from missing notes', async () => {
  const { notes, owner } = await team();
  const missing = notes + '/' + randomUUID();
  await api.patch(missing).auth(owner.token, bearer).send({}).expect(400);
  await api
    .get(notes + '/xyz')
    .auth(owner.token, bearer)
    .expect(400);
  await api.get(missing).auth(owner.token, bearer).expect(404);
  await api
    .patch(missing)
    .auth(owner.token, bearer)
    .send({ ...draft, version: 1 })
    .expect(404);
  await api
    .delete(missing)
    .query({ version: 1, trashGeneration: 1 })
    .auth(owner.token, bearer)
    .expect(404);
});

test('another team owner cannot list, create, read, edit or delete across teams', async () => {
  const a = await team();
  const b = await team();
  const created = await api.post(a.notes).auth(a.owner.token, bearer).send(draft).expect(201);
  const path = a.notes + '/' + created.body.data.id;
  await api.get(a.notes).auth(b.owner.token, bearer).expect(404);
  await api.post(a.notes).auth(b.owner.token, bearer).send(draft).expect(404);
  await api.get(path).auth(b.owner.token, bearer).expect(404);
  await api
    .patch(path)
    .auth(b.owner.token, bearer)
    .send({ version: 1, title: 'changed' })
    .expect(404);
  await api
    .delete(path)
    .query({ version: 1, trashGeneration: 1 })
    .auth(b.owner.token, bearer)
    .expect(404);
  await api.get(path).auth(a.owner.token, bearer).expect(200, created.body);
});

test('a user in both teams cannot move a note ID to a different URL or leak search counts', async () => {
  const a = await team();
  const b = await team();
  await db.orm.TeamMember.create({ teamId: a.id, userId: b.owner.id });
  const token = b.owner.token;
  const created = await api.post(a.notes).auth(token, bearer).send(draft).expect(201);
  const wrong = b.notes + '/' + created.body.data.id;
  await api.get(wrong).auth(token, bearer).expect(404);
  await api.patch(wrong).auth(token, bearer).send({ version: 1, title: 'changed' }).expect(404);
  await api.delete(wrong).query({ version: 1, trashGeneration: 1 }).auth(token, bearer).expect(404);
  await api
    .get(b.notes)
    .auth(token, bearer)
    .query({ search: draft.title })
    .expect(200, {
      data: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
  await api
    .get(a.notes + '/' + created.body.data.id)
    .auth(token, bearer)
    .expect(200, created.body);
});

test('removal revokes even the author’s access on the existing token and preserves their note', async () => {
  const { id, owner, members, notes } = await team();
  const author = await member(id);
  const created = await api.post(notes).auth(author.token, bearer).send(draft).expect(201);
  const path = notes + '/' + created.body.data.id;
  await api
    .delete(members + '/' + author.id)
    .auth(owner.token, bearer)
    .expect(204);
  await api.get('/api/v1/auth/me').auth(author.token, bearer).expect(200);
  await api.get(notes).auth(author.token, bearer).expect(404);
  await api.post(notes).auth(author.token, bearer).send(draft).expect(404);
  await api.get(path).auth(author.token, bearer).expect(404);
  await api
    .patch(path)
    .auth(author.token, bearer)
    .send({ ...draft, version: 1 })
    .expect(404);
  await api
    .delete(path)
    .query({ version: 1, trashGeneration: 1 })
    .auth(author.token, bearer)
    .expect(404);
  await api.get(path).auth(owner.token, bearer).expect(200, created.body);
});

test('two editors race on one version, then the loser can merge and retry', async () => {
  const { id, owner, notes } = await team();
  const editor = await member(id);
  const created = await api.post(notes).auth(owner.token, bearer).send(draft).expect(201);
  const path = notes + '/' + created.body.data.id;
  const save = (token: string, content: string) =>
    api.patch(path).auth(token, bearer).send({ version: 1, content });

  const results = await Promise.all([save(owner.token, 'A'), save(editor.token, 'B')]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const index = results[0].status === 200 ? 0 : 1;
  const winner = results[index];
  const loser = index === 0 ? results[1] : results[0];
  expect(winner.body.data).toMatchObject({ version: 2, content: index === 0 ? 'A' : 'B' });
  expect(loser.body.error.code).toBe('VERSION_CONFLICT');
  await api
    .delete(path)
    .auth(owner.token, bearer)
    .query({ version: 1, trashGeneration: 1 })
    .expect(409);
  const retryToken = index === 0 ? editor.token : owner.token;
  await api.get(path).auth(retryToken, bearer).expect(200, winner.body);
  const merged = await api
    .patch(path)
    .auth(retryToken, bearer)
    .send({ version: 2, content: 'A and B' })
    .expect(200);
  expect(merged.body.data).toMatchObject({ version: 3, title: draft.title, content: 'A and B' });
});

test('versions are assigned by the server and required for edits and deletion', async () => {
  const { owner, notes } = await team();
  await api
    .post(notes)
    .auth(owner.token, bearer)
    .send({ ...draft, version: 5 })
    .expect(400);
  const created = await api.post(notes).auth(owner.token, bearer).send(draft).expect(201);
  const path = notes + '/' + created.body.data.id;
  for (const version of [undefined, '1', null, 0, -1, 1.5]) {
    await api.patch(path).auth(owner.token, bearer).send({ version, title: 'bad' }).expect(400);
  }
  await api.patch(path).auth(owner.token, bearer).send({ version: 1 }).expect(400);
  await api.delete(path).auth(owner.token, bearer).expect(400);
  await api
    .delete(path)
    .auth(owner.token, bearer)
    .query({ version: 0, trashGeneration: 1 })
    .expect(400);
  await api.get(path).auth(owner.token, bearer).expect(200, created.body);
});

test('validation explains missing versions, empty edits and unsupported fields without reflecting values', async () => {
  const { owner, notes } = await team();
  const path = notes + '/' + randomUUID();
  const invalid = async (body: object) => {
    const res = await api.patch(path).auth(owner.token, bearer).send(body).expect(400);
    expect(res.text).not.toContain('sensitive');
    return res.body.error.details;
  };
  expect(await invalid({ content: 'sensitive' })).toContainEqual({
    path: 'version',
    code: 'invalid_type',
    message: 'Provide the current note version as a positive integer.',
  });
  expect(await invalid({ version: 1 })).toContainEqual({
    path: '$',
    code: 'custom',
    message: 'Provide a title, content or both.',
  });
  expect(await invalid({ version: 1, title: ' ', authorId: 'sensitive' })).toEqual(
    expect.arrayContaining([
      { path: 'title', code: 'too_small', message: 'Provide a non-blank title.' },
      { path: 'authorId', code: 'unrecognized_keys', message: 'Remove this unsupported field.' },
    ]),
  );
  const malformed = await api
    .get(notes)
    .auth(owner.token, bearer)
    .query({ page: 'sensitive' })
    .expect(400);
  expect(malformed.text).not.toContain('sensitive');
  expect(malformed.body.error.details[0]).toMatchObject({
    path: 'page',
    message: expect.stringContaining('positive integer'),
  });
});

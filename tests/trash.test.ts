import { afterEach, expect, test, vi } from 'vitest';
import { db } from '../src/config/db.js';
import { purgeExpiredNotes, startTrashCleanup } from '../src/modules/notes/trash.js';
import { api, member, team } from './fixtures.js';

const bearer = { type: 'bearer' } as const;
const hour = 60 * 60 * 1000;
const retention = 30 * 24 * hour;

afterEach(() => {
  vi.useRealTimers();
});

async function trashNote(notes: string, token: string, deletedAt?: Date) {
  const { body } = await api
    .post(notes)
    .auth(token, bearer)
    .send({ title: 'Discarded', content: 'First version' })
    .expect(201);
  const id: string = body.data.id;
  const url = notes + '/' + id;
  await api
    .patch(url)
    .auth(token, bearer)
    .send({ version: 1, content: 'Second version' })
    .expect(200);
  await api.delete(url).auth(token, bearer).query({ version: 2 }).expect(204);
  expect(await db.orm.Note.where({ id }).first()).toMatchObject({
    version: 2,
    deletedAt: expect.any(Date),
    content: 'Second version',
  });
  if (deletedAt) await db.orm.Note.where({ id }).update({ deletedAt });
  return { id, url, history: url + '/revisions', restore: url + '/revisions/2/restore' };
}

async function expectPurged(id: string) {
  expect(await db.orm.Note.where({ id }).all()).toEqual([]);
  expect(await db.orm.NoteRevision.where({ noteId: id }).all()).toEqual([]);
}

test('only the owner can empty team trash, including every author and revision', async () => {
  const group = await team();
  const author = await member(group.id);
  const other = await team();
  const path = group.path + '/trash';
  const own = await trashNote(group.notes, group.owner.token);
  const shared = await trashNote(group.notes, author.token);
  const separate = await trashNote(other.notes, other.owner.token);
  const active = await trashNote(group.notes, author.token);
  const recovered = await api
    .post(active.restore)
    .auth(author.token, bearer)
    .send({ version: 2 })
    .expect(200);

  await api.delete(path).expect(401);
  await api.delete(path).auth(author.token, bearer).expect(403);
  await api.delete(path).auth(other.owner.token, bearer).expect(404);
  const empty = () => api.delete(path).auth(group.owner.token, bearer);
  await empty().query({ search: 'only these' }).expect(400);
  await empty().send({ noteId: shared.id }).expect(400);
  await empty().type('text').send(shared.id).expect(400);
  for (const note of [own, shared]) {
    expect(await db.orm.NoteRevision.where({ noteId: note.id }).all()).toHaveLength(1);
  }

  await empty().expect(204, '');
  await empty().expect(204, '');
  for (const note of [own, shared]) {
    await expectPurged(note.id);
    await api.get(note.history).auth(group.owner.token, bearer).expect(404);
    await api.post(note.restore).auth(group.owner.token, bearer).send({ version: 2 }).expect(404);
  }
  await api.get(active.url).auth(author.token, bearer).expect(200, recovered.body);
  for (const note of [active, separate]) {
    expect(await db.orm.NoteRevision.where({ noteId: note.id }).all()).toHaveLength(1);
  }
  await api.get(separate.history).auth(other.owner.token, bearer).expect(200);
});

test('trash expires at exactly 30 days even before the next sweep', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const cutoff = Date.now() - retention;
  const { notes, owner } = await team();
  const expired = await trashNote(notes, owner.token, new Date(cutoff));
  const recent = await trashNote(notes, owner.token, new Date(cutoff + 1));
  const recoverable = await trashNote(notes, owner.token, new Date(cutoff + 1));
  const list = await api
    .get(notes)
    .auth(owner.token, bearer)
    .query({ deleted: true, search: 'Discarded' })
    .expect(200);
  expect(list.body.pagination.total).toBe(2);
  expect(list.body.data).not.toContainEqual(expect.objectContaining({ id: expired.id }));
  await api.get(expired.history).auth(owner.token, bearer).expect(404);
  await api.post(expired.restore).auth(owner.token, bearer).send({ version: 2 }).expect(404);
  await api.get(recent.history).auth(owner.token, bearer).expect(200);
  await api.post(recoverable.restore).auth(owner.token, bearer).send({ version: 2 }).expect(200);

  await purgeExpiredNotes();
  await expectPurged(expired.id);
  expect(await db.orm.NoteRevision.where({ noteId: recent.id }).all()).toHaveLength(1);
  vi.setSystemTime(Date.now() + 1);
  await purgeExpiredNotes();
  await expectPurged(recent.id);
  await api.get(recoverable.url).auth(owner.token, bearer).expect(200);
  expect(await db.orm.NoteRevision.where({ noteId: recoverable.id }).all()).toHaveLength(1);
});

test('cleanup catches up at startup, runs hourly across teams and stops on shutdown', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  const cutoff = Date.now() - retention;
  const first = await team();
  const second = await team();
  const overdue = await trashNote(first.notes, first.owner.token, new Date(cutoff - hour));
  const next = await trashNote(second.notes, second.owner.token, new Date(cutoff + hour));
  const later = await trashNote(first.notes, first.owner.token, new Date(cutoff + 2 * hour));
  const stop = startTrashCleanup();
  try {
    await vi.waitFor(() => expectPurged(overdue.id));
    expect(await db.orm.Note.where({ id: next.id }).first()).toBeTruthy();
    await vi.advanceTimersByTimeAsync(hour);
    await vi.waitFor(() => expectPurged(next.id));
  } finally {
    await stop();
  }
  await vi.advanceTimersByTimeAsync(hour);
  expect(await db.orm.Note.where({ id: later.id }).first()).toBeTruthy();
});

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
  await api.delete(url).auth(token, bearer).query({ version: 2, trashGeneration: 1 }).expect(204);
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
    .send({ version: 2, trashGeneration: 2 })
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
    await api
      .post(note.restore)
      .auth(group.owner.token, bearer)
      .send({ version: 2, trashGeneration: 2 })
      .expect(404);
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
  await api
    .post(expired.restore)
    .auth(owner.token, bearer)
    .send({ version: 2, trashGeneration: 2 })
    .expect(404);
  await api.get(recent.history).auth(owner.token, bearer).expect(200);
  await api
    .post(recoverable.restore)
    .auth(owner.token, bearer)
    .send({ version: 2, trashGeneration: 2 })
    .expect(200);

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

test('delayed deletes and recoveries cannot undo a later trash decision at the same version', async () => {
  // Even identical timestamps must not let a request cross trash cycles.
  vi.useFakeTimers({ toFake: ['Date'] });
  const { id, notes, owner } = await team();
  const author = await member(id);
  const {
    body: { data: initial },
  } = await api
    .post(notes)
    .auth(author.token, bearer)
    .send({ title: 'Plan', content: 'Original' })
    .expect(201);
  const url = notes + '/' + initial.id;
  const trash = (trashGeneration: number) =>
    api.delete(url).auth(owner.token, bearer).query({ version: initial.version, trashGeneration });
  const recover = (trashGeneration: number) =>
    api
      .post(url + '/revisions/1/restore')
      .auth(author.token, bearer)
      .send({ version: initial.version, trashGeneration });
  const preview = async () =>
    (
      await api
        .get(url + '/revisions')
        .auth(author.token, bearer)
        .expect(200)
    ).body;

  await trash(initial.trashGeneration).expect(204);
  const first = await preview();
  const restored = await recover(first.current.trashGeneration).expect(200);
  expect(restored.body.data).toMatchObject({ version: 1, trashGeneration: 3, deletedAt: null });
  const staleDelete = await trash(initial.trashGeneration).expect(409);
  expect(staleDelete.body.error.code).toBe('VERSION_CONFLICT');
  await api.get(url).auth(author.token, bearer).expect(200, restored.body);

  await trash(restored.body.data.trashGeneration).expect(204);
  const second = await preview();
  expect(second.current.deletedAt).toBe(first.current.deletedAt);
  expect(second.current.trashGeneration).not.toBe(first.current.trashGeneration);
  const staleRecovery = await recover(first.current.trashGeneration).expect(409);
  expect(staleRecovery.body.error.code).toBe('VERSION_CONFLICT');
  expect(await preview()).toEqual(second);
  await api.get(url).auth(author.token, bearer).expect(404);

  await recover(second.current.trashGeneration).expect(200);
  expect(await preview()).toMatchObject({
    currentVersion: 1,
    current: { deletedAt: null, trashGeneration: 5 },
    data: [],
  });
});

test('delete and restore require a valid trash generation even with the right content version', async () => {
  const { notes, owner } = await team();
  const note = await trashNote(notes, owner.token);
  for (const trashGeneration of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER]) {
    const state = { version: 2, trashGeneration };
    const invalid = await api.post(note.restore).auth(owner.token, bearer).send(state).expect(400);
    expect(invalid.body.error.details[0].path).toBe('trashGeneration');
  }
  await api
    .post(note.restore)
    .auth(owner.token, bearer)
    .send({ version: 2, trashGeneration: 2 })
    .expect(200);
  for (const trashGeneration of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER]) {
    const invalid = await api
      .delete(note.url)
      .auth(owner.token, bearer)
      .query({ version: 2, trashGeneration })
      .expect(400);
    expect(invalid.body.error.details[0].path).toBe('trashGeneration');
  }
  await api.get(note.url).auth(owner.token, bearer).expect(200);
});

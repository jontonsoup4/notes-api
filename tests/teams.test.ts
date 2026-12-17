import { db } from '../src/config/db.js';
import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { api, member, team, teams, user } from './fixtures.js';

const bearer = { type: 'bearer' } as const;

test('creator is the sole owner and only joined teams appear in the index', async () => {
  const creator = await user();
  await team();
  const { body } = await api
    .post(teams)
    .auth(creator.token, bearer)
    .send({ name: '  Research  ' })
    .expect(201);
  const path = teams + '/' + body.data.id;
  expect(body.data.name).toBe('Research');
  await api.get(path).auth(creator.token, bearer).expect(200, body);
  await api
    .get(teams)
    .auth(creator.token, bearer)
    .expect(200, { data: [body.data] });
  const members = await api
    .get(path + '/members')
    .auth(creator.token, bearer)
    .expect(200);
  expect(members.body.data).toEqual([
    {
      role: 'OWNER',
      createdAt: expect.any(String),
      user: { id: creator.id, email: creator.email, createdAt: expect.any(String) },
    },
  ]);
});

test('owner invites a teammate who accepts once and loses access after removal', async () => {
  const { id, owner, members, path } = await team();
  const candidate = await user();
  const body = { email: candidate.email.toUpperCase() };
  const invites = path + '/invitations';
  await api.post(members).auth(owner.token, bearer).send(body).expect(404);
  const invite = await api
    .post(invites)
    .auth(owner.token, bearer)
    .send(body)
    .expect('Cache-Control', 'no-store')
    .expect(201);
  const { token } = invite.body.data;
  const stored = await db.orm.Invitation.where({ teamId: id, email: candidate.email }).first();
  expect(stored?.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
  await api.get(path).auth(candidate.token, bearer).expect(404);
  const accept = () =>
    api
      .post(invites + '/accept')
      .auth(candidate.token, bearer)
      .send({ token });
  const results = await Promise.all([accept(), accept()]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 404]);
  const added = results.find((r) => r.status === 201);
  expect.assert(added);
  expect(added.body.data.role).toBe('MEMBER');
  expect(added.body.data.user.id).toBe(candidate.id);
  expect(added.text).not.toContain('passwordHash');
  await api.post(invites).auth(owner.token, bearer).send(body).expect(409);
  await api.get(path).auth(candidate.token, bearer).expect(200);
  const list = await api.get(members).auth(candidate.token, bearer).expect(200);
  expect(list.body.data).toHaveLength(2);
  await api
    .delete(members + '/' + candidate.id)
    .auth(owner.token, bearer)
    .expect(204, '');
  await accept().expect(404);
  await api.get(path).auth(candidate.token, bearer).expect(404);
  await api.get(teams).auth(candidate.token, bearer).expect(200, { data: [] });
  await api
    .delete(members + '/' + candidate.id)
    .auth(owner.token, bearer)
    .expect(404);
});

test('invitation requires the latest token, matching account and correct team', async () => {
  const a = await team();
  const b = await team();
  const candidate = await user();
  const issue = async () => {
    const res = await api
      .post(a.path + '/invitations')
      .auth(a.owner.token, bearer)
      .send({ email: candidate.email })
      .expect(201);
    return res.body.data.token as string;
  };
  const old = await issue();
  const token = await issue();
  await api
    .post(b.path + '/invitations')
    .auth(b.owner.token, bearer)
    .send({ email: candidate.email })
    .expect(201);
  const accept = a.path + '/invitations/accept';
  await api.post(accept).send({ token }).expect(401);
  await api.post(accept).auth(candidate.token, bearer).send({ token, role: 'OWNER' }).expect(400);
  await api.post(accept).auth(candidate.token, bearer).send({ token: old }).expect(404);
  await api.post(accept).auth(b.owner.token, bearer).send({ token }).expect(404);
  await api
    .post(b.path + '/invitations/accept')
    .auth(candidate.token, bearer)
    .send({ token })
    .expect(404);
  await api.post(accept).auth(candidate.token, bearer).send({ token }).expect(201);
});

test('expired invitations grant no access', async () => {
  const { id, owner, path } = await team();
  const candidate = await user();
  const invite = await api
    .post(path + '/invitations')
    .auth(owner.token, bearer)
    .send({ email: candidate.email })
    .expect(201);
  await db.orm.Invitation.where({ teamId: id, email: candidate.email }).update({
    expiresAt: new Date(0),
  });
  await api
    .post(path + '/invitations/accept')
    .auth(candidate.token, bearer)
    .send({ token: invite.body.data.token })
    .expect(404);
  await api.get(path).auth(candidate.token, bearer).expect(404);
});

test('a member cannot invite or remove anyone, including themselves', async () => {
  const { id, members, owner, path } = await team();
  const actor = await member(id);
  await api
    .post(path + '/invitations')
    .auth(actor.token, bearer)
    .send({ email: 'any@example.com' })
    .expect(403);
  for (const target of [actor, owner]) {
    await api
      .delete(members + '/' + target.id)
      .auth(actor.token, bearer)
      .expect(403);
  }
});

test('owner cannot remove themselves and can invite before registration', async () => {
  const { owner, members, path } = await team();
  await api
    .delete(members + '/' + owner.id)
    .auth(owner.token, bearer)
    .expect(403);
  await api
    .post(path + '/invitations')
    .auth(owner.token, bearer)
    .send({ email: 'missing@example.com' })
    .expect(201);
});

test('outsiders get the same response for absent and inaccessible teams', async () => {
  const { path, members, owner } = await team();
  const outsider = await user();
  const missing = await api
    .get(teams + '/' + randomUUID())
    .auth(outsider.token, bearer)
    .expect(404);
  await api.get(path).auth(outsider.token, bearer).expect(404, missing.body);
  await api.get(members).auth(outsider.token, bearer).expect(404, missing.body);
  await api
    .post(path + '/invitations')
    .auth(outsider.token, bearer)
    .send({ email: outsider.email })
    .expect(404, missing.body);
  await api
    .delete(members + '/' + owner.id)
    .auth(outsider.token, bearer)
    .expect(404, missing.body);
});

test('rejects invalid names, role injection and malformed IDs', async () => {
  const { owner, members, path } = await team();
  await api.get(teams).expect(401);
  await api.post(teams).auth(owner.token, bearer).send({ name: '\ud800' }).expect(400);
  await api.post(teams).auth(owner.token, bearer).send({ name: '  ' }).expect(400);
  await api
    .get(teams + '/invalid')
    .auth(owner.token, bearer)
    .expect(400);
  await api
    .post(path + '/invitations')
    .auth(owner.token, bearer)
    .send({ email: owner.email, role: 'OWNER' })
    .expect(400);
  await api
    .delete(members + '/bad-id')
    .auth(owner.token, bearer)
    .expect(400);
});

test('SQLite rejects a second owner even outside the HTTP layer', async () => {
  const { id } = await team();
  const other = await user();
  await expect(
    db.orm.TeamMember.create({ teamId: id, userId: other.id, role: 'OWNER' }),
  ).rejects.toMatchObject({ sqlState: '23505' });
  expect(await db.orm.TeamMember.where({ teamId: id }).all()).toHaveLength(1);
});

test('a fresh invitation restores access and authorship on the same login after removal', async () => {
  const { id, owner, members, notes, path } = await team();
  const author = await member(id);
  const created = await api
    .post(notes)
    .auth(author.token, bearer)
    .send({ title: 'My note', content: 'Still here' })
    .expect(201);
  const url = notes + '/' + created.body.data.id;
  await api
    .delete(members + '/' + author.id)
    .auth(owner.token, bearer)
    .expect(204);
  await api.get(url).auth(author.token, bearer).expect(404);
  const invite = await api
    .post(path + '/invitations')
    .auth(owner.token, bearer)
    .send({ email: author.email })
    .expect(201);
  await api.get(url).auth(author.token, bearer).expect(404);
  await api
    .post(path + '/invitations/accept')
    .auth(author.token, bearer)
    .send({ token: invite.body.data.token })
    .expect(201);
  await api
    .get(url)
    .auth(author.token, bearer)
    .expect('Cache-Control', 'no-store')
    .expect(200, created.body);
  await api
    .delete(url)
    .auth(author.token, bearer)
    .query({ version: 1, trashGeneration: 1 })
    .expect(204);
});

test('management requires live ownership and does not expose a team to outsiders', async () => {
  const group = await team();
  const actor = await member(group.id);
  const other = await team();
  const path = group.path;
  const actions = [
    () => api.patch(path).send({ name: 'Research' }),
    () => api.get(path + '/invitations'),
    () => api.delete(path + '/invitations').send({ email: other.owner.email }),
    () => api.post(path + '/ownership').send({ userId: actor.id }),
    () => api.delete(path).send({ confirmName: 'Design' }),
  ];
  for (const action of actions) {
    await action().expect(401);
    await action().auth(actor.token, bearer).expect(403);
    await action().auth(other.owner.token, bearer).expect(404);
  }
  await api
    .delete(path + '/membership')
    .auth(other.owner.token, bearer)
    .expect(404);
  const rename = (body: object) => api.patch(path).auth(group.owner.token, bearer).send(body);
  await rename({ name: '   ' }).expect(400);
  await rename({ name: 'New', role: 'OWNER' }).expect(400);
  const renamed = await rename({ name: ' Research ' }).expect(200);
  expect(renamed.body.data).toMatchObject({ name: 'Research', id: group.id });
  await api.get(path).auth(actor.token, bearer).expect(200, renamed.body);
});

test('pending invites only expose active recipient and expiry, and revocation is team scoped', async () => {
  const a = await team();
  const b = await team();
  const candidate = await user();
  const issue = async (group: typeof a, email: string) =>
    (
      await api
        .post(group.path + '/invitations')
        .auth(group.owner.token, bearer)
        .send({ email })
        .expect(201)
    ).body.data;
  const first = await issue(a, candidate.email);
  const other = await issue(b, candidate.email);
  const expiredEmail = 'expired@example.com';
  await issue(a, expiredEmail);
  await db.orm.Invitation.where({ teamId: a.id, email: expiredEmail }).update({
    expiresAt: new Date(0),
  });
  const path = a.path + '/invitations';
  await api
    .get(path)
    .auth(a.owner.token, bearer)
    .expect(200, { data: [{ email: candidate.email, expiresAt: first.expiresAt }] });
  const revoke = () => api.delete(path).auth(a.owner.token, bearer);
  await revoke().expect(400);
  await revoke().send({ email: candidate.email.toUpperCase() }).expect(204);
  await revoke().send({ email: candidate.email }).expect(404);
  await api.get(path).auth(a.owner.token, bearer).expect(200, { data: [] });
  await api
    .post(path + '/accept')
    .auth(candidate.token, bearer)
    .send({ token: first.token })
    .expect(404);
  await api
    .post(b.path + '/invitations/accept')
    .auth(candidate.token, bearer)
    .send({ token: other.token })
    .expect(201);
});

test('transfer rolls back for a nonmember, changes permissions immediately and lets the previous owner leave', async () => {
  const { id, path, owner, notes, members } = await team();
  const next = await member(id);
  const other = await team();
  const transfer = (userId: string) =>
    api
      .post(path + '/ownership')
      .auth(owner.token, bearer)
      .send({ userId });
  const leave = (token: string) => api.delete(path + '/membership').auth(token, bearer);
  const original = await api
    .post(notes)
    .auth(owner.token, bearer)
    .send({ title: 'Keep', content: 'Durable' })
    .expect(201);
  await leave(owner.token).expect(403);
  await transfer(owner.id).expect(409);
  await transfer(other.owner.id).expect(404);
  await transfer(next.id).expect(204);
  const roster = await api.get(members).auth(owner.token, bearer).expect(200);
  expect(roster.body.data).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ role: 'OWNER', user: expect.objectContaining({ id: next.id }) }),
      expect.objectContaining({ role: 'MEMBER', user: expect.objectContaining({ id: owner.id }) }),
    ]),
  );
  await transfer(owner.id).expect(403);
  await api.delete(path).auth(owner.token, bearer).send({ confirmName: 'Design' }).expect(403);
  await leave(next.token).expect(403);
  await leave(owner.token).expect(204);
  await api.get(notes).auth(owner.token, bearer).expect(404);
  await leave(owner.token).expect(404);
  await api
    .get(notes + '/' + original.body.data.id)
    .auth(next.token, bearer)
    .expect(200, original.body);
});

test('owner deletion requires the current team name and cascades only within the selected team', async () => {
  const group = await team();
  const other = await team();
  const author = await member(group.id);
  const { path, notes, owner } = group;
  const draft = { title: 'Notes', content: 'First' };
  const created = await api.post(notes).auth(author.token, bearer).send(draft).expect(201);
  const url = notes + '/' + created.body.data.id;
  await api
    .patch(url)
    .auth(owner.token, bearer)
    .send({ version: 1, content: 'Second' })
    .expect(200);
  await api
    .delete(url)
    .auth(owner.token, bearer)
    .query({ version: 2, trashGeneration: 1 })
    .expect(204);
  await api.post(notes).auth(owner.token, bearer).send(draft).expect(201);
  await api
    .post(path + '/invitations')
    .auth(owner.token, bearer)
    .send({ email: other.owner.email })
    .expect(201);
  const remove = () => api.delete(path).auth(owner.token, bearer);
  await remove().expect(400);
  await api.patch(path).auth(owner.token, bearer).send({ name: 'Renamed' }).expect(200);
  await remove().send({ confirmName: 'Design' }).expect(409);
  await api.get(path).auth(author.token, bearer).expect(200);
  await remove().send({ confirmName: 'Renamed' }).expect(204);
  await api.get(path).auth(owner.token, bearer).expect(404);
  const teamId = group.id;
  expect(await db.orm.Team.where({ id: teamId }).all()).toEqual([]);
  expect(await db.orm.Note.where({ teamId }).all()).toEqual([]);
  expect(await db.orm.TeamMember.where({ teamId }).all()).toEqual([]);
  expect(await db.orm.Invitation.where({ teamId }).all()).toEqual([]);
  expect(await db.orm.NoteRevision.where({ noteId: created.body.data.id }).all()).toEqual([]);
  await api.get(other.path).auth(other.owner.token, bearer).expect(200);
  await api.get(teams).auth(author.token, bearer).expect(200, { data: [] });
});

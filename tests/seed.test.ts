import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { db } from '../src/config/db.js';
import { api, user } from './fixtures.js';

function run(command: 'seed' | 'reset', password = '', mode = 'development') {
  return spawnSync(process.execPath, ['--import', 'tsx', `prisma/${command}.ts`], {
    env: { ...process.env, NODE_ENV: mode, DEMO_PASSWORD: password },
    encoding: 'utf8',
  });
}

test('reset clears all application data and leaves the database ready for a separate seed', async () => {
  expect(run('seed', randomBytes(18).toString('hex')).status).toBe(0);
  const other = await user();
  const note = await db.orm.Note.first();
  expect.assert(note);
  await db.orm.Invitation.create({
    teamId: note.teamId,
    email: other.email,
    tokenHash: 'test',
    expiresAt: new Date(),
  });
  await db.orm.NoteRevision.create({
    noteId: note.id,
    version: note.version,
    title: note.title,
    content: note.content,
    archivedById: note.authorId,
  });
  await db.orm.Note.where({ id: note.id }).update({ deletedAt: new Date() });

  expect(run('reset', '', 'production').status).toBe(1);
  expect(await db.orm.User.all()).toHaveLength(4);
  expect(await db.orm.Team.all()).toHaveLength(2);

  const reset = run('reset');
  expect(reset.status, reset.stderr).toBe(0);
  expect(await db.orm.User.all()).toEqual([]);
  expect(await db.orm.Team.all()).toEqual([]);
  expect(await db.orm.TeamMember.all()).toEqual([]);
  expect(await db.orm.Invitation.all()).toEqual([]);
  expect(await db.orm.Note.all()).toEqual([]);
  expect(await db.orm.NoteRevision.all()).toEqual([]);

  const password = randomBytes(18).toString('hex');
  expect(run('seed', password).status).toBe(0);
  expect(await db.orm.User.all()).toHaveLength(3);
  expect(await db.orm.Note.all()).toHaveLength(3);
  for (const email of ['ada@example.com', 'ben@example.com', 'cam@example.com']) {
    await api.post('/api/v1/auth/login').send({ email, password }).expect(200);
  }
});

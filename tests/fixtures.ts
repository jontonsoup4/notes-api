import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/config/db.js';
import { env } from '../src/config/env.js';

export const api = request(createApp());
export const teams = '/api/v1/teams';

export async function user() {
  const account = await db.orm.User.create({
    email: randomUUID() + '@example.com',
    passwordHash: 'login-disabled',
  });
  const token = jwt.sign({}, env.JWT_SECRET, { subject: account.id, expiresIn: 600 });
  return { id: account.id, email: account.email, token };
}

export async function team() {
  const owner = await user();
  const { id } = await db.orm.Team.create({ name: 'Design' });
  await db.orm.TeamMember.create({ teamId: id, userId: owner.id, role: 'OWNER' });
  const path = teams + '/' + id;
  return { id, owner, path, notes: path + '/notes', members: path + '/members' };
}

export async function member(teamId: string) {
  const account = await user();
  await db.orm.TeamMember.create({ userId: account.id, teamId });
  return account;
}

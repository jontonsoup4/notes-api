import { randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { expect, test } from 'vitest';
import { createApp } from '../src/app.js';
import { db } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { api, user } from './fixtures.js';

const auth = '/api/v1/auth';
const registration = auth + '/register';
const login = auth + '/login';
const me = auth + '/me';
const password = randomBytes(18).toString('hex');
const email = 'user@example.com';

test('health reports liveness and includes security headers', async () => {
  await api
    .get('/health')
    .expect('X-Content-Type-Options', 'nosniff')
    .expect(200, { data: { status: 'ok' } });
});

test('registers a normalized email, stores a hash, logs in and resolves the signed identity', async () => {
  const result = await api
    .post(registration)
    .send({ email: ' USER@Example.com ', password })
    .expect(201);
  const profile = result.body.data;
  expect(profile).toEqual({ id: expect.any(String), email, createdAt: expect.any(String) });
  const row = await db.orm.User.where({ email }).first();
  expect.assert(row);
  expect(await bcrypt.compare(password, row.passwordHash)).toBe(true);
  const response = await api
    .post(login)
    .send({ email: email.toUpperCase(), password })
    .expect('Cache-Control', 'no-store')
    .expect(200);
  expect(response.body.data).toEqual({ token: expect.any(String), expiresIn: 600 });
  await api
    .get(me)
    .auth(response.body.data.token, { type: 'bearer' })
    .expect('Cache-Control', 'no-store')
    .expect(200, { data: profile });
});

test('duplicate registrations return 409 after normalization', async () => {
  const account = await user();
  await api.post(registration).send({ email: account.email.toUpperCase(), password }).expect(409);
});

test('wrong password and unknown account return the same error', async () => {
  const credentials = { email: 'invalid@example.com', password };
  await api.post(registration).send(credentials).expect(201);
  const wrong = await api
    .post(login)
    .send({ ...credentials, password: password + 'x' })
    .expect(401);
  await api.post(login).send({ email: 'missing@example.com', password }).expect(401, wrong.body);
});

test('missing, malformed, forged, expired and non-expiring tokens are rejected', async () => {
  const { id } = await user();
  await api.get(me).expect('Cache-Control', 'no-store').expect(401);
  for (const token of [
    'malformed',
    jwt.sign({ sub: id }, randomBytes(32), { expiresIn: 60 }),
    jwt.sign({ sub: id }, env.JWT_SECRET, { expiresIn: -1 }),
    jwt.sign({ sub: id }, env.JWT_SECRET),
    jwt.sign({ sub: randomUUID() }, env.JWT_SECRET, { expiresIn: 60 }),
  ]) {
    await api.get(me).auth(token, { type: 'bearer' }).expect(401);
  }
});

test.each([
  { email: 'invalid', password },
  { email, password: 'short' },
  { email, password: 'é'.repeat(37) },
  { email, password, role: 'OWNER' },
])('rejects invalid registration %# without echoing credentials', async (body) => {
  const result = await api.post(registration).send(body).expect(400);
  expect(result.body.error.code).toBe('VALIDATION_ERROR');
  expect(result.text).not.toContain(body.password);
});

test('rejects malformed or oversized JSON with a safe JSON error', async () => {
  const result = await api.post(login).type('json').send('{"password":"private"').expect(400);
  expect(result.text).not.toContain('private');
  await api
    .post(login)
    .send({ password: 'x'.repeat(262144) })
    .expect(413)
    .expect('Content-Type', /json/);
});

test('limits registration and login together', async () => {
  const limited = request(createApp());
  for (let i = 0; i < 30; i++) await limited.post(login).send({}).expect(400);
  await limited.post(registration).send({}).expect(429).expect('Retry-After', /\d+/);
});

test('unknown routes and malformed path encoding use JSON errors', async () => {
  await api
    .get('/unknown')
    .expect(404, { error: { code: 'NOT_FOUND', message: 'Resource not found' } });
  const actor = await user();
  await api
    .get('/api/v1/teams/%FF')
    .auth(actor.token, { type: 'bearer' })
    .expect(400)
    .expect('Content-Type', /json/);
});

test('password validation explains the byte limit without disclosing credentials', async () => {
  const secret = 'é'.repeat(37);
  const result = await api.post(registration).send({ email, password: secret }).expect(400);
  expect(result.text).not.toContain(secret);
  expect(result.body.error.details).toContainEqual({
    path: 'password',
    code: 'custom',
    message: 'Password must fit within 72 UTF-8 bytes',
  });
});

test('concurrent registrations of the same normalized email create one account', async () => {
  const email = randomUUID() + '@example.com';
  const results = await Promise.all([
    api.post(registration).send({ email, password }),
    api.post(registration).send({ email: ' ' + email.toUpperCase() + ' ', password }),
  ]);
  expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
  expect(await db.orm.User.where({ email }).all()).toHaveLength(1);
});

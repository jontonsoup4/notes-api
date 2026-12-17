import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { ApiError } from '../../utils/errors.js';
import type { Credentials } from './auth.schema.js';

export const publicUser = ['id', 'email', 'createdAt'] as const;
const rounds = 12;
// Even an unknown email goes through one password comparison.
const dummyHash = bcrypt.hashSync(randomBytes(32).toString('hex'), rounds);

export async function register({ email, password }: Credentials) {
  const passwordHash = await bcrypt.hash(password, rounds);
  return db.orm.User.select(...publicUser).create({ email, passwordHash });
}

export async function login({ email, password }: Credentials) {
  const user = await db.orm.User.select('id', 'passwordHash').where({ email }).first();
  const matches = await bcrypt.compare(password, user?.passwordHash ?? dummyHash);
  if (!user || !matches) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const token = jwt.sign({}, env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn: env.JWT_TTL_SECONDS,
  });
  return { token, expiresIn: env.JWT_TTL_SECONDS };
}

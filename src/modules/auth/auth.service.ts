import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { db } from '../../config/db';
import { env } from '../../config/env';
import { ApiError } from '../../utils/errors';
import type { Credentials } from './auth.schema';

export const publicUser = { id: true, email: true, createdAt: true };
const rounds = 12;
// Even an unknown email goes through one password comparison.
const dummyHash = bcrypt.hashSync(randomBytes(32).toString('hex'), rounds);

export async function register({ email, password }: Credentials) {
  const passwordHash = await bcrypt.hash(password, rounds);
  return db.user.create({ data: { email, passwordHash }, select: publicUser });
}

export async function login({ email, password }: Credentials) {
  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, passwordHash: true },
  });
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

import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { db } from '../config/db';
import { env } from '../config/env';
import { publicUser } from '../modules/auth/auth.service';
import { unauthorized } from '../utils/errors';

declare module 'express-serve-static-core' {
  interface Locals {
    user: { id: string; email: string; createdAt: Date };
  }
}

const claims = z.object({ sub: z.uuid(), exp: z.number() });

export const authenticate: RequestHandler = async (req, res, next) => {
  const token = /^Bearer ([^\s]+)$/i.exec(req.get('authorization') ?? '')?.[1];
  if (!token) throw unauthorized();

  let userId: string;
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    userId = claims.parse(payload).sub;
  } catch {
    throw unauthorized();
  }

  const user = await db.user.findUnique({ where: { id: userId }, select: publicUser });
  if (!user) throw unauthorized();
  res.locals.user = user;
  next();
};

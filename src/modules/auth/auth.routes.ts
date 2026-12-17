import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticate } from '../../middleware/auth.js';
import { credentials } from './auth.schema.js';
import { login, register } from './auth.service.js';

export function authRouter() {
  const router = Router();
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts' } },
  });

  router.post('/register', limit, async (req, res) => {
    const user = await register(credentials.parse(req.body));
    res.status(201).json({ data: user });
  });

  router.post('/login', limit, async (req, res) => {
    res.json({ data: await login(credentials.parse(req.body)) });
  });

  router.get('/me', authenticate, (_req, res) => {
    res.json({ data: res.locals.user });
  });
  return router;
}

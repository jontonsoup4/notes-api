import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { authenticate } from './middleware/auth.js';
import { handleErrors } from './middleware/errors.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { teamRouter } from './modules/teams/teams.routes.js';
import { notFound } from './utils/errors.js';

export function createApp(demoRoot = 'dist/demo') {
  const app = express();
  app.use(helmet());
  app.use('/demo', express.static(demoRoot));
  app.use('/api/v1', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '256kb' }));
  app.get('/health', (_req, res) => {
    res.json({ data: { status: 'ok' } });
  });

  app.use('/api/v1/auth', authRouter());
  const writes = rateLimit({
    windowMs: 60_000,
    limit: 120,
    skip: (req) => ['GET', 'HEAD', 'OPTIONS'].includes(req.method),
    keyGenerator: (_req, res) => res.locals.user.id,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many writes. Try again shortly.' } },
  });
  app.use('/api/v1/teams', authenticate, writes, teamRouter);
  app.use((_req, _res, next) => next(notFound()));
  app.use(handleErrors);
  return app;
}

import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../utils/errors.js';

export const handleErrors: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code }));
    res
      .status(400)
      .json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid request data', details } });
    return;
  }

  if (err instanceof ApiError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }

  // Prisma maps SQLite primary key and unique violations to SQLSTATE 23505.
  if (err instanceof Error && 'sqlState' in err && err.sqlState === '23505') {
    res.status(409).json({ error: { code: 'CONFLICT', message: 'Resource already exists' } });
    return;
  }

  // Express body parsing and URL decoding errors can include raw user input.
  if (err instanceof Error && 'status' in err && [400, 413, 415].includes(Number(err.status))) {
    const status = Number(err.status);
    const message =
      status === 413
        ? 'Request too large'
        : status === 415
          ? 'Unsupported encoding'
          : 'Malformed request';
    res.status(status).json({ error: { code: 'INVALID_REQUEST', message } });
    return;
  }

  console.error('Unexpected request error', err instanceof Error ? err.name : 'Unknown');
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
};

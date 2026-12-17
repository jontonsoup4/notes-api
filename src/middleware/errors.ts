import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../utils/errors.js';

function validationDetails(error: ZodError) {
  return error.issues.flatMap<{ path: string; code: string; message: string }>((issue) => {
    const path = issue.path.join('.') || '$';
    const code = issue.code;
    if (code === 'unrecognized_keys') {
      // Zod's default message quotes every client-supplied key.
      return issue.keys.slice(0, 10).map((key) => ({
        path: /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key) ? key : path,
        code,
        message: 'Remove this unsupported field.',
      }));
    }
    if (path === 'trashGeneration') {
      return [
        {
          path,
          code,
          message: 'Provide the current trashGeneration from the note or its history.',
        },
      ];
    }
    if (path === 'version' && code !== 'too_big') {
      return [{ path, code, message: 'Provide the current note version as a positive integer.' }];
    }
    // Only expose messages for schema checks that describe constraints without values.
    let message = 'Check this field.';
    switch (issue.code) {
      case 'invalid_type':
        message = `Expected ${issue.expected}.`;
        break;
      case 'too_small':
      case 'too_big':
      case 'invalid_format':
      case 'invalid_value':
      case 'custom':
        message = issue.message;
    }
    return [{ path, code, message }];
  });
}

export const handleErrors: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof ZodError) {
    const details = validationDetails(err);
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

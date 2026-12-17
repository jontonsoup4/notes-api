import { toUSVString } from 'node:util';
import { z } from 'zod';

// SQLite LIKE stops at NUL and UTF-8 encoding replaces unpaired surrogates.
export const plainText = z
  .string()
  .refine(
    (value) => toUSVString(value) === value && !value.includes('\0'),
    'Use well-formed Unicode text without NUL characters.',
  );

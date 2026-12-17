import { z } from 'zod';
import { plainText } from '../../utils/text.js';
import { teamParams } from '../teams/teams.schema.js';

export const noteParams = teamParams.extend({ noteId: z.uuid() });
export const createNote = z.strictObject({
  title: plainText.trim().min(1, 'Provide a non-blank title.').max(200),
  content: plainText.max(50000),
});
// Both counters must have room for a safe increment.
const maxWriteVersion = Number.MAX_SAFE_INTEGER - 1;
const version = z.int().positive().max(maxWriteVersion);
export const restoreNote = z.strictObject({ version, trashGeneration: version });
export type NoteState = z.infer<typeof restoreNote>;
export const editNote = createNote
  .partial()
  .extend({ version })
  .refine(({ title, content }) => title !== undefined || content !== undefined, {
    message: 'Provide a title, content or both.',
  });

const positiveInt = (max: number) =>
  z
    .string()
    .regex(/^[1-9]\d*$/, 'Use a positive integer without leading zeros.')
    .transform(Number)
    .pipe(z.number().int().max(max));

export const deleteQuery = z.strictObject({
  version: positiveInt(maxWriteVersion),
  trashGeneration: positiveInt(maxWriteVersion),
});

export const revisionParams = noteParams.extend({ revision: positiveInt(Number.MAX_SAFE_INTEGER) });
export const pageQuery = z.strictObject({
  page: positiveInt(1000000).default(1),
  limit: positiveInt(100).default(20),
});
export const noteQuery = pageQuery.extend({
  search: plainText.trim().min(1).max(200).optional(),
  deleted: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

export type PageQuery = z.infer<typeof pageQuery>;
export type NoteInput = z.infer<typeof createNote>;
export type NotePatch = z.infer<typeof editNote>;
export type NoteQuery = z.infer<typeof noteQuery>;

import { z } from 'zod';
import { plainText } from '../../utils/text.js';
import { teamParams } from '../teams/teams.schema.js';

export const noteParams = teamParams.extend({ noteId: z.uuid() });
export const createNote = z.strictObject({
  title: plainText.trim().min(1).max(200),
  content: plainText.max(50000),
});
const version = z.int().positive();
export const editNote = createNote
  .partial()
  .extend({ version })
  .refine(({ title, content }) => title !== undefined || content !== undefined, {
    message: 'Provide a title, content or both.',
  });

const positiveInt = (max: number) =>
  z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().max(max));

export const deleteQuery = z.strictObject({ version: positiveInt(Number.MAX_SAFE_INTEGER) });

export const noteQuery = z.strictObject({
  search: plainText.trim().min(1).max(200).optional(),
  page: positiveInt(1000000).default(1),
  limit: positiveInt(100).default(20),
});

export type NoteInput = z.infer<typeof createNote>;
export type NotePatch = z.infer<typeof editNote>;
export type NoteQuery = z.infer<typeof noteQuery>;

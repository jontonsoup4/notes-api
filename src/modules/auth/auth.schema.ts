import { z } from 'zod';

export const email = z.string().trim().toLowerCase().max(254).email();
export const password = z
  .string()
  .min(10)
  .refine((value) => Buffer.byteLength(value) <= 72, {
    message: 'Password must fit within 72 UTF-8 bytes',
  });
export const credentials = z.strictObject({ email, password });
export type Credentials = z.infer<typeof credentials>;

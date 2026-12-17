import 'dotenv/config';
import { z } from 'zod';

const config = z.object({
  DATABASE_URL: z.string().regex(/^file:.+/),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  JWT_SECRET: z.string().regex(/^[a-fA-F0-9]{64}$/),
  JWT_TTL_SECONDS: z.coerce.number().int().min(1).max(86400).default(3600),
});

const parsed = config.safeParse(process.env);
if (!parsed.success) {
  const keys = parsed.error.issues.map((issue) => issue.path.join('.'));
  throw new Error('Invalid environment variables: ' + keys.join(', '));
}
export const env = parsed.data;

import { resolve } from 'node:path';

// Keep file: URLs relative to prisma/ so existing installations use the same database.
export function databasePath(url: string) {
  if (!url.startsWith('file:') || url === 'file:') throw new Error('Invalid DATABASE_URL');
  return resolve('prisma', url.slice('file:'.length));
}

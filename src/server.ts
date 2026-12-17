import { access, constants } from 'node:fs/promises';
import { databasePath } from './config/database-path.js';
import { db } from './config/db.js';
import { env } from './config/env.js';
import { createApp } from './app.js';

async function closeDatabase() {
  try {
    await db.close();
  } catch {
    console.error('Failed to close database');
    process.exitCode = 1;
  }
}

async function start() {
  try {
    // Avoid creating an empty file on a mistyped URL. The first query also
    // makes Prisma check the database signature against the compiled contract.
    await access(databasePath(env.DATABASE_URL), constants.R_OK | constants.W_OK);
    await db.orm.Note.select('version', 'deletedAt').first();
  } catch {
    console.error(
      'Database unavailable or out of date. Check DATABASE_URL and file permissions, then run npm run db:migrate.',
    );
    process.exitCode = 1;
    await closeDatabase();
    return;
  }

  const server = createApp().listen(env.PORT, '127.0.0.1', (error) => {
    if (error) {
      console.error('Failed to start Notes API', error.message);
      process.exitCode = 1;
      void closeDatabase();
      return;
    }
    console.log('Notes API listening on port', env.PORT);
  });

  function shutdown() {
    const deadline = setTimeout(() => process.exit(1), 10000);
    deadline.unref();
    server.close((error) => {
      if (error) process.exitCode = 1;
      void closeDatabase();
    });
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

await start();

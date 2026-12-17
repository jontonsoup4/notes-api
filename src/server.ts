import { verifyDatabase } from './config/verify-database.js';
import { databasePath } from './config/database-path.js';
import { db } from './config/db.js';
import { env } from './config/env.js';
import { startTrashCleanup } from './modules/notes/trash.js';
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
    await verifyDatabase(databasePath(env.DATABASE_URL));
    await db.orm.Note.select('version', 'deletedAt').first();
  } catch {
    console.error(
      'Database unavailable or out of date. Check DATABASE_URL and file permissions, then run npm run db:migrate.',
    );
    process.exitCode = 1;
    await closeDatabase();
    return;
  }

  let stopCleanup: ReturnType<typeof startTrashCleanup> | undefined;
  const server = createApp().listen(env.PORT, '127.0.0.1', (error) => {
    if (error) {
      console.error('Failed to start Notes API', error.message);
      process.exitCode = 1;
      void closeDatabase();
      return;
    }
    stopCleanup = startTrashCleanup();
    console.log('Notes API listening on port', env.PORT);
  });

  function shutdown() {
    const deadline = setTimeout(() => process.exit(1), 10000);
    deadline.unref();
    const drained = stopCleanup?.() ?? Promise.resolve();
    server.close((error) => {
      if (error) process.exitCode = 1;
      void drained.then(closeDatabase);
    });
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

await start();

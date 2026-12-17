import { DatabaseSync } from 'node:sqlite';
import { databasePath } from '../src/config/database-path.js';
import { env } from '../src/config/env.js';
import { verifyDatabase } from '../src/config/verify-database.js';

async function reset() {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to reset the database in production.');
    process.exitCode = 1;
    return;
  }

  const path = databasePath(env.DATABASE_URL);
  await verifyDatabase(path);
  const database = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  try {
    // Teams cascade to memberships, invitations, notes and their revisions.
    database.exec('BEGIN; DELETE FROM Team; DELETE FROM User; COMMIT;');
  } finally {
    // Closing also rolls back an unfinished transaction.
    database.close();
  }
  console.log('Cleared all application data. Run npm run db:seed to create demo accounts.');
}

reset().catch(() => {
  console.error('Reset failed. Check DATABASE_URL, file permissions and migrations.');
  process.exitCode = 1;
});

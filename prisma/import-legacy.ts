import 'dotenv/config';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { databasePath } from '../src/config/database-path.js';

const source = process.argv[2];
if (!source) throw new Error('Usage: npm run db:import -- path/to/old.db');
const target = databasePath(process.env.DATABASE_URL ?? '');

// Only copy application rows. Prisma 8 maintains its own schema and migration history.
const database = new DatabaseSync(target);
try {
  database.prepare('ATTACH DATABASE ? AS legacy').run(pathToFileURL(source).href + '?mode=ro');
  database.exec('PRAGMA foreign_keys = ON; BEGIN');
  if (!database.prepare('SELECT 1 FROM main.prisma_signatures').get()) {
    throw new Error('Run npm run db:migrate on the new database first.');
  }

  const tables = {
    User: 'id, email, passwordHash',
    Team: 'id, name',
    TeamMember: 'teamId, userId, role',
    Note: 'id, teamId, authorId, title, content',
  };
  // Prisma 6 stored epoch milliseconds. SQLite defaults can also produce UTC text.
  const timestamp = (column: string) => `CASE WHEN typeof(${column}) = 'integer'
    THEN strftime('%Y-%m-%dT%H:%M:%fZ', ${column} / 1000.0, 'unixepoch')
    ELSE strftime('%Y-%m-%dT%H:%M:%fZ', ${column}) END`;

  for (const [table, columns] of Object.entries(tables)) {
    if (database.prepare(`SELECT 1 FROM main."${table}" LIMIT 1`).get()) {
      throw new Error('The destination database must be empty.');
    }
    database.exec(`INSERT INTO main."${table}" (${columns}, createdAt, updatedAt)
      SELECT ${columns}, ${timestamp('createdAt')}, ${timestamp('updatedAt')}
      FROM legacy."${table}"`);
  }
  database.exec('COMMIT');
  console.log('Imported users, teams, memberships and notes.');
} finally {
  // Closing rolls back the entire import if any check or insert failed.
  database.close();
}

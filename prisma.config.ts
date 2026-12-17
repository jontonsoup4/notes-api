import 'dotenv/config';
import { definePrismaConfig } from 'prisma/config';
import { defineConfig } from '@prisma/orm-sqlite/config';
import { databasePath } from './src/config/database-path.js';

// SQLite creates the database during migration. Keep new files private on POSIX.
process.umask(0o077);

export default definePrismaConfig({
  orm: defineConfig({
    contract: './prisma/contract.prisma',
    output: './src/config/generated',
    migrations: { dir: './prisma/migrations' },
    db: { connection: process.env.DATABASE_URL && databasePath(process.env.DATABASE_URL) },
  }),
});

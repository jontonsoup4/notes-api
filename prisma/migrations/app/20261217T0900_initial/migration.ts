#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/80ae6ae77278a3564ef079fc7ea575ea4f6ceed9d5c52abee8b43e339c06972f/contract.js';
import endContract from '../../snapshots/80ae6ae77278a3564ef079fc7ea575ea4f6ceed9d5c52abee8b43e339c06972f/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  foreignKey,
  rawSql,
  primaryKey,
  sql,
  unique,
} from '@prisma/orm-sqlite/migration';

// The SQLite planner cannot yet express role checks, partial indexes or index order.
function createObject(name: string, ddl: string, table?: string) {
  const objectType = table ? 'index' : 'table';
  const label = `Create ${objectType} ${name}`;
  const exists = 'SELECT 1 FROM sqlite_master WHERE type = ?1 AND name = ?2';
  const params = [objectType, name];
  return rawSql({
    id: `${objectType}.${name}`,
    label,
    operationClass: 'additive',
    target: { id: 'sqlite', details: { objectType, name, table } },
    precheck: [{ description: 'Check absence', sql: `SELECT NOT EXISTS (${exists})`, params }],
    execute: [{ description: label, sql: ddl }],
    postcheck: [{ description: 'Check creation', sql: `SELECT EXISTS (${exists})`, params }],
  });
}

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        table: 'Note',
        columns: [
          col('authorId', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('content', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('createdAt', 'TEXT', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'sqlite/datetime@1' },
          }),
          col('id', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('teamId', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('title', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('updatedAt', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/datetime@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          foreignKey(['authorId'], 'User', ['id'], { onDelete: 'restrict', onUpdate: 'cascade' }),
          foreignKey(['teamId'], 'Team', ['id'], { onDelete: 'cascade', onUpdate: 'cascade' }),
        ],
      }),
      this.createTable({
        table: 'Team',
        columns: [
          col('createdAt', 'TEXT', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'sqlite/datetime@1' },
          }),
          col('id', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('name', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('updatedAt', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/datetime@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      createObject(
        'TeamMember',
        `CREATE TABLE "TeamMember" (
        "teamId" TEXT NOT NULL,
        "userId" TEXT NOT NULL,
        "role" TEXT NOT NULL DEFAULT 'MEMBER' CHECK ("role" IN ('OWNER', 'MEMBER')),
        "createdAt" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        "updatedAt" TEXT NOT NULL,
        PRIMARY KEY ("teamId", "userId"),
        FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
        FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )`,
      ),
      this.createTable({
        table: 'User',
        columns: [
          col('createdAt', 'TEXT', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'sqlite/datetime@1' },
          }),
          col('email', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('id', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('passwordHash', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('updatedAt', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/datetime@1' } }),
        ],
        constraints: [primaryKey(['id']), unique(['email'])],
      }),
      this.createIndex({
        table: 'Note',
        index: 'Note_authorId_idx_e47547ed',
        columns: ['authorId'],
      }),
      this.createIndex({ table: 'Note', index: 'Note_teamId_idx_f2b72ab3', columns: ['teamId'] }),
      this.createIndex({
        table: 'TeamMember',
        index: 'TeamMember_teamId_idx_f2b72ab3',
        columns: ['teamId'],
      }),
      this.createIndex({
        table: 'TeamMember',
        index: 'TeamMember_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      createObject(
        'TeamMember_one_owner',
        `CREATE UNIQUE INDEX "TeamMember_one_owner" ON "TeamMember" ("teamId") WHERE "role" = 'OWNER'`,
        'TeamMember',
      ),
      createObject(
        'Note_teamId_updatedAt_id_idx',
        'CREATE INDEX "Note_teamId_updatedAt_id_idx" ON "Note" ("teamId", "updatedAt" DESC, "id")',
        'Note',
      ),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

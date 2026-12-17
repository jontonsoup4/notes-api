#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/35c15d2ca8ef2b201266455a7fed5aab7290010ee6d7eed34bda50299620e5db/contract';
import endContract from '../../snapshots/35c15d2ca8ef2b201266455a7fed5aab7290010ee6d7eed34bda50299620e5db/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f83864f6d7178d8844328ced94c7503e70c2911eb632abe0ef02527b4b7607a9/contract';
import startContract from '../../snapshots/f83864f6d7178d8844328ced94c7503e70c2911eb632abe0ef02527b4b7607a9/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  foreignKey,
  primaryKey,
  sql,
} from '@prisma/orm-sqlite/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        table: 'NoteRevision',
        columns: [
          col('archivedAt', 'TEXT', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'sqlite/datetime@1' },
          }),
          col('archivedById', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('content', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('noteId', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('title', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('version', 'INTEGER', { notNull: true, codecRef: { codecId: 'sqlite/integer@1' } }),
        ],
        constraints: [
          primaryKey(['noteId', 'version']),
          foreignKey(['archivedById'], 'User', ['id'], {
            onDelete: 'restrict',
            onUpdate: 'cascade',
          }),
          foreignKey(['noteId'], 'Note', ['id'], { onDelete: 'cascade', onUpdate: 'cascade' }),
        ],
      }),
      this.addColumn({
        table: 'Note',
        column: {
          name: 'deletedAt',
          typeSql: 'TEXT',
          codecRef: { codecId: 'sqlite/datetime@1' },
          nullable: true,
        },
      }),
      this.createIndex({
        table: 'NoteRevision',
        index: 'NoteRevision_archivedById_idx_d546efc6',
        columns: ['archivedById'],
      }),
      this.createIndex({
        table: 'NoteRevision',
        index: 'NoteRevision_noteId_idx_0612c5b1',
        columns: ['noteId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

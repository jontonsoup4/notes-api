#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/80ae6ae77278a3564ef079fc7ea575ea4f6ceed9d5c52abee8b43e339c06972f/contract';
import startContract from '../../snapshots/80ae6ae77278a3564ef079fc7ea575ea4f6ceed9d5c52abee8b43e339c06972f/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c73712d545e4e78bafe8a63738ca3f239bb8613f9d4d28315696588d11d88f4a/contract';
import endContract from '../../snapshots/c73712d545e4e78bafe8a63738ca3f239bb8613f9d4d28315696588d11d88f4a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, foreignKey, primaryKey } from '@prisma/orm-sqlite/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        table: 'Invitation',
        columns: [
          col('email', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('expiresAt', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/datetime@1' } }),
          col('teamId', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('tokenHash', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
        ],
        constraints: [
          primaryKey(['teamId', 'email']),
          foreignKey(['teamId'], 'Team', ['id'], { onDelete: 'cascade', onUpdate: 'cascade' }),
        ],
      }),
      this.createIndex({
        table: 'Invitation',
        index: 'Invitation_teamId_idx_f2b72ab3',
        columns: ['teamId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

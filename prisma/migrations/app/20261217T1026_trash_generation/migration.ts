#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/35c15d2ca8ef2b201266455a7fed5aab7290010ee6d7eed34bda50299620e5db/contract';
import startContract from '../../snapshots/35c15d2ca8ef2b201266455a7fed5aab7290010ee6d7eed34bda50299620e5db/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/db610712db58fd570c5a425fda42a7cdbd51995fbc2aa41ebeb4d5a002aeaaa2/contract';
import endContract from '../../snapshots/db610712db58fd570c5a425fda42a7cdbd51995fbc2aa41ebeb4d5a002aeaaa2/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-sqlite/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        table: 'Note',
        column: {
          name: 'trashGeneration',
          typeSql: 'INTEGER',
          default: { kind: 'literal', value: '1' },
          codecRef: { codecId: 'sqlite/integer@1' },
          nullable: false,
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

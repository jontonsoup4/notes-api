#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/c73712d545e4e78bafe8a63738ca3f239bb8613f9d4d28315696588d11d88f4a/contract';
import startContract from '../../snapshots/c73712d545e4e78bafe8a63738ca3f239bb8613f9d4d28315696588d11d88f4a/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f83864f6d7178d8844328ced94c7503e70c2911eb632abe0ef02527b4b7607a9/contract';
import endContract from '../../snapshots/f83864f6d7178d8844328ced94c7503e70c2911eb632abe0ef02527b4b7607a9/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-sqlite/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        table: 'Note',
        column: {
          name: 'version',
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

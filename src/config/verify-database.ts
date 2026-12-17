import { access, constants } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import contract from './generated/contract.json' with { type: 'json' };

export async function verifyDatabase(path: string) {
  await access(path, constants.R_OK | constants.W_OK);
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    // Prisma 8's first-query signature check only warns on a mismatch.
    const signature = database
      .prepare("SELECT core_hash, profile_hash FROM prisma_signatures WHERE space = 'app'")
      .get();
    if (
      signature?.core_hash !== contract.storage.storageHash ||
      signature.profile_hash !== contract.profileHash
    ) {
      throw new Error('Prisma contract signature missing or incompatible');
    }

    // Manual schema changes can leave a valid signature behind.
    const columns = database.prepare('SELECT name FROM pragma_table_info(?)');
    const tables = contract.storage.namespaces.__unbound__.entries.table;
    for (const [table, definition] of Object.entries(tables)) {
      const actual = new Set(columns.all(table).map((row) => row.name));
      if (Object.keys(definition.columns).some((name) => !actual.has(name))) {
        throw new Error('Missing table or column in ' + table);
      }
    }
  } finally {
    database.close();
  }
}

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SqlExecutor } from './types.js';

export interface SqlMigration {
  id: string;
  sql: string;
}

const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('./migrations', import.meta.url));

/** Loads `.sql` migration files from disk in lexicographical order. */
export function loadMigrations(dir: string = DEFAULT_MIGRATIONS_DIR): SqlMigration[] {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return files.map((file) => ({
    id: file,
    sql: readFileSync(join(dir, file), 'utf8'),
  }));
}

/** Applies unapplied SQL migrations idempotently inside a locked transaction. */
export async function migrate(
  executor: SqlExecutor,
  migrations: readonly SqlMigration[] = loadMigrations(),
): Promise<string[]> {
  return await executor.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['party_games_schema_migrations']);
    await tx.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
    );
    const existing = await tx.query<{ id: string }>('SELECT id FROM schema_migrations');
    const appliedIds = new Set(existing.rows.map((row) => row.id));
    const newlyApplied: string[] = [];

    for (const migration of migrations) {
      if (appliedIds.has(migration.id)) {
        continue;
      }
      if (tx.exec) {
        await tx.exec(migration.sql);
      } else {
        await tx.query(migration.sql);
      }
      await tx.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id]);
      appliedIds.add(migration.id);
      newlyApplied.push(migration.id);
    }

    return newlyApplied;
  });
}

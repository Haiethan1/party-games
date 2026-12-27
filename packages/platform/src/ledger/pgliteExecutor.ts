import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { SqlClient, SqlExecutor, SqlQueryResult } from './types.js';

function toPgliteClient(target: PGlite | Transaction): SqlClient {
  return {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<SqlQueryResult<Row>> {
      const res = await target.query<Row>(sql, params !== undefined ? [...params] : undefined);
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rowCount ?? res.rows.length,
      };
    },
    async exec(sql: string): Promise<void> {
      await target.exec(sql);
    },
  };
}

/** Creates an in-process PGlite-backed `SqlExecutor` for tests (no Docker required). */
export function createPgliteExecutor(db: PGlite = new PGlite()): SqlExecutor {
  const rootClient = toPgliteClient(db);

  return {
    query: rootClient.query,
    ...(rootClient.exec ? { exec: rootClient.exec } : {}),
    async transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> {
      return await db.transaction(async (tx) => await fn(toPgliteClient(tx)));
    },
    async close(): Promise<void> {
      await db.close();
    },
  };
}

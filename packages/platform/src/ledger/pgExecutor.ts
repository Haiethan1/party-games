import pg from 'pg';
import type { SqlClient, SqlExecutor, SqlQueryResult } from './types.js';

function toPgClient(client: pg.Pool | pg.PoolClient): SqlClient {
  return {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<SqlQueryResult<Row>> {
      const res =
        params !== undefined
          ? await client.query<Row>(sql, [...params])
          : await client.query<Row>(sql);
      return {
        rows: res.rows,
        rowCount: res.rowCount,
      };
    },
    async exec(sql: string): Promise<void> {
      await client.query(sql);
    },
  };
}

/** Creates a `pg.Pool`-backed `SqlExecutor` for production Postgres connections. */
export function createPgExecutor(
  configOrUrl: string | pg.PoolConfig,
  onPoolError: (err: Error) => void = () => {},
): SqlExecutor {
  const pool = new pg.Pool(
    typeof configOrUrl === 'string' ? { connectionString: configOrUrl } : configOrUrl,
  );
  // An idle client dropping (DB restart) emits 'error'; unhandled, it would crash the process.
  pool.on('error', onPoolError);
  const rootClient = toPgClient(pool);

  return {
    query: rootClient.query,
    ...(rootClient.exec ? { exec: rootClient.exec } : {}),
    async transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(toPgClient(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve the original failure if rollback also errors.
        }
        throw err;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

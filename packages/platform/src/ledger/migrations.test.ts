import { expect, it } from 'vitest';
import { migrate } from './migrations.js';
import { createPgliteExecutor } from './pgliteExecutor.js';

// Runs on every boot against existing databases, so a second run must be a no-op.
it('applies migrations idempotently and tracks schema_migrations', async () => {
  const executor = createPgliteExecutor();
  const all = [
    '001_init.sql',
    '002_auth.sql',
    '003_session_expiry.sql',
    '004_shared_names.sql',
    '005_game_log.sql',
    '006_passwords.sql',
    '007_finished_games.sql',
  ];
  try {
    expect(await migrate(executor)).toEqual(all);
    expect(await migrate(executor)).toEqual([]);
    const { rows } = await executor.query<{ id: string }>(
      'SELECT id FROM schema_migrations ORDER BY id',
    );
    expect(rows.map((r) => r.id)).toEqual(all);
  } finally {
    await executor.close?.();
  }
});

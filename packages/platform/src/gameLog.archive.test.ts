import { expect, it } from 'vitest';
import { SqlGameLog } from './gameLog.js';
import { migrate } from './ledger/migrations.js';
import { createPgliteExecutor } from './ledger/pgliteExecutor.js';

it('archives only replay fields, including zero-move games, and rejects gaps', async () => {
  const db = createPgliteExecutor();
  try {
    await migrate(db);
    const log = new SqlGameLog(db);
    const setup = {
      roomId: 'room',
      code: 'SECRET',
      gameId: 'game',
      seed: 'seed',
      hostId: 'p1',
      config: undefined,
      password: 'secret-password',
      removedClientIds: ['removed-client'],
      players: [
        {
          id: 'p1',
          name: 'Private Name',
          seatToken: 'secret-token',
          clientId: 'private-client',
          isBot: false,
        },
      ],
    };
    await log.start(setup);
    await log.archive('room');
    await log.archive('room');
    let result = await db.query<{ record: unknown }>('SELECT record FROM finished_games');
    expect(result.rows).toEqual([
      { record: { gameId: 'game', seed: 'seed', players: ['p1'], log: [] } },
    ]);
    await log.start({ ...setup, seed: 'second' });
    await log.append('room', 2, { playerId: 'p1', action: { type: 'move' }, at: 1 });
    await log.archive('room');
    result = await db.query<{ record: unknown }>('SELECT record FROM finished_games');
    expect(result.rows).toHaveLength(1);
  } finally {
    await db.close?.();
  }
});

it('retains only the newest 100 finished games', async () => {
  const db = createPgliteExecutor();
  try {
    await migrate(db);
    const log = new SqlGameLog(db);
    for (let i = 0; i < 101; i++) {
      await log.start({
        roomId: 'room',
        code: 'ABCD',
        gameId: 'game',
        seed: `seed-${i}`,
        hostId: 'p1',
        config: undefined,
        players: [],
      });
      await log.archive('room');
    }
    const { rows } = await db.query<{ seed: string }>(
      'SELECT seed FROM finished_games ORDER BY id',
    );
    expect(rows).toHaveLength(100);
    expect(rows[0]?.seed).toBe('seed-1');
  } finally {
    await db.close?.();
  }
});

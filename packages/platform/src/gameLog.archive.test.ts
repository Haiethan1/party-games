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

it('archives bot difficulties and omits bots when no bots played', async () => {
  const db = createPgliteExecutor();
  try {
    await migrate(db);
    const log = new SqlGameLog(db);
    await log.start({
      roomId: 'room-bots',
      code: 'BOTS',
      gameId: 'thirteen',
      seed: 'bot-seed',
      hostId: 'p1',
      config: undefined,
      players: [
        { id: 'p1', name: 'Alice', seatToken: 't1', isBot: false },
        { id: 'p2', name: 'Bot 1', seatToken: null, isBot: true, difficulty: 'hard' },
        { id: 'p3', name: 'Bot 2', seatToken: null, isBot: true },
        { id: 'p4', name: 'Bot 3', seatToken: null, isBot: true, difficulty: 'easy' },
      ],
    });
    await log.archive('room-bots');
    const { rows } = await db.query<{ record: Record<string, unknown> }>(
      'SELECT record FROM finished_games WHERE seed = $1',
      ['bot-seed'],
    );
    expect(rows[0]?.record['bots']).toEqual({
      p2: 'hard',
      p3: 'normal',
      p4: 'easy',
    });

    await log.start({
      roomId: 'room-humans',
      code: 'HUMN',
      gameId: 'thirteen',
      seed: 'human-seed',
      hostId: 'p1',
      config: undefined,
      players: [
        { id: 'p1', name: 'Alice', seatToken: 't1', isBot: false },
        { id: 'p2', name: 'Bob', seatToken: 't2', isBot: false },
      ],
    });
    await log.archive('room-humans');
    const humanRows = await db.query<{ record: Record<string, unknown> }>(
      'SELECT record FROM finished_games WHERE seed = $1',
      ['human-seed'],
    );
    expect(humanRows.rows[0]?.record).not.toHaveProperty('bots');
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

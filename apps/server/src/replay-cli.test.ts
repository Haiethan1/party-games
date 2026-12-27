import { challenge24, solve } from '@party-games/challenge24';
import { expect, it } from 'vitest';
import { migrate } from '../../../packages/platform/src/ledger/migrations.js';
import { createPgliteExecutor } from '../../../packages/platform/src/ledger/pgliteExecutor.js';
import { replayCli } from './replay-cli.js';

it('lists and replays a finished game and rejects unknown ids', async () => {
  const db = createPgliteExecutor();
  try {
    await migrate(db);
    const players = ['p1', 'p2'];
    const seed = 'cli-test';
    const config = { rounds: 1 };
    const state = challenge24.init(seed, config, players);
    const action = { type: 'answer' as const, expression: solve(state.hand) };
    const record = {
      gameId: 'challenge24',
      seed,
      config,
      players,
      log: [{ actor: 'p1', action, at: 0 }],
    };
    const { rows } = await db.query<{ id: string }>(
      'INSERT INTO finished_games (seed, record) VALUES ($1, $2::jsonb) RETURNING id',
      [seed, JSON.stringify(record)],
    );
    const lines: string[] = [];
    await replayCli(db, undefined, (line) => lines.push(line));
    expect(lines[0]).toContain('challenge24 2 players 1 moves');
    lines.length = 0;
    await replayCli(db, String(rows[0]!.id), (line) => lines.push(line));
    expect(lines[0]).toContain('answer');
    expect(lines[1]).toContain('"p1":1');
    expect(lines[1]).toContain('"p2":-1');
    await expect(replayCli(db, '999', () => {})).rejects.toThrow('Unknown game id');
  } finally {
    await db.close?.();
  }
});

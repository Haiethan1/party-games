import { pathToFileURL } from 'node:url';
import { replay, type GamePlugin, type GameRecord } from '@party-games/game-kit';
import { createPgExecutor, type SqlExecutor } from '@party-games/platform';
import { defaultRegistry } from './registry.js';

type RecordWithGame = GameRecord<{ type: string }> & { gameId: string };

export async function replayCli(
  db: SqlExecutor,
  id: string | undefined,
  print: (line: string) => void,
): Promise<void> {
  if (id === undefined) {
    const { rows } = await db.query<{ id: string; finished_at: Date; record: RecordWithGame }>(
      'SELECT id, finished_at, record FROM finished_games ORDER BY finished_at DESC, id DESC',
    );
    for (const row of rows) {
      const botEntries = row.record.bots ? Object.entries(row.record.bots) : [];
      const botsSuffix =
        botEntries.length > 0
          ? ` bots: ${botEntries.map(([playerId, level]) => `${playerId}=${level}`).join(',')}`
          : '';
      print(
        `${row.id} ${new Date(row.finished_at).toISOString()} ${row.record.gameId} ${row.record.players.length} players ${row.record.log.length} moves${botsSuffix}`,
      );
    }
    return;
  }
  if (!/^\d+$/.test(id)) throw new Error('Unknown game id');
  const { rows } = await db.query<{ record: RecordWithGame }>(
    'SELECT record FROM finished_games WHERE id::text = $1',
    [id],
  );
  const record = rows[0]?.record;
  if (!record) throw new Error('Unknown game id');
  const plugin = defaultRegistry[record.gameId] as
    GamePlugin<unknown, { type: string }, unknown, unknown> | undefined;
  if (!plugin) throw new Error('Unknown game');
  if (record.bots && Object.keys(record.bots).length > 0) {
    print(`Bots: ${JSON.stringify(record.bots)}`);
  }
  for (const move of record.log) print(JSON.stringify(move));
  const state = replay(plugin, record);
  if (!plugin.isTerminal(state)) throw new Error('Game is not terminal');
  print(`Points: ${JSON.stringify(plugin.settle(state))}`);
}

async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is required');
  const db = createPgExecutor(url);
  try {
    await replayCli(db, process.argv[2], console.log);
  } finally {
    await db.close?.();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}

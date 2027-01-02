import type { BotDifficulty, PlayerId } from '@party-games/game-kit';
import type { SqlExecutor } from './ledger/types.js';
import type { GameMove, GameSetup, SavedGame } from './rooms.js';

const FINISHED_GAME_LIMIT = 100;

export interface GameLog {
  /** Replaces the room's whole log. A null `seed` is a saved lobby, with no moves. */
  start(setup: GameSetup): Promise<void>;
  /** `step` counts from 1. */
  append(roomId: string, step: number, move: GameMove): Promise<void>;
  archive(roomId: string): Promise<void>;
  remove(roomId: string): Promise<void>;
  /** Games whose last move is newer than `maxIdleMs`; older ones are deleted. */
  load(maxIdleMs: number): Promise<SavedGame[]>;
}

export class SqlGameLog implements GameLog {
  constructor(private readonly db: SqlExecutor) {}

  async start(setup: GameSetup): Promise<void> {
    await this.db.query(
      `WITH removed AS (DELETE FROM game_log WHERE room_id = $1 AND step > 0)
       INSERT INTO game_log (room_id, step, entry, at) VALUES ($1, 0, $2::jsonb, NOW())
       ON CONFLICT (room_id, step) DO UPDATE SET entry = EXCLUDED.entry, at = NOW()`,
      [setup.roomId, JSON.stringify(setup)],
    );
  }

  async append(roomId: string, step: number, move: GameMove): Promise<void> {
    await this.insert(roomId, step, move);
  }

  async archive(roomId: string): Promise<void> {
    const { rows } = await this.db.query<{ step: number; entry: unknown }>(
      'SELECT step, entry FROM game_log WHERE room_id = $1 ORDER BY step',
      [roomId],
    );
    if (!rows.length || rows.some((row, index) => row.step !== index)) return;
    const setup = rows[0]!.entry as GameSetup;
    if (!setup.seed) return;
    const bots: Record<PlayerId, BotDifficulty> = {};
    for (const player of setup.players) {
      if (player.isBot) {
        bots[player.id] = player.difficulty ?? 'normal';
      }
    }
    const record = {
      gameId: setup.gameId,
      seed: setup.seed,
      ...(setup.config === undefined ? {} : { config: setup.config }),
      players: setup.players.map((player) => player.id),
      ...(Object.keys(bots).length > 0 ? { bots } : {}),
      log: rows.slice(1).map(({ entry }) => {
        const move = entry as GameMove;
        return { actor: move.playerId, action: move.action, at: move.at };
      }),
    };
    await this.db.transaction(async (tx) => {
      await tx.query(
        'INSERT INTO finished_games (seed, record) VALUES ($1, $2::jsonb) ON CONFLICT (seed) DO NOTHING',
        [setup.seed, JSON.stringify(record)],
      );
      await tx.query(
        'DELETE FROM finished_games WHERE id NOT IN (SELECT id FROM finished_games ORDER BY finished_at DESC, id DESC LIMIT $1)',
        [FINISHED_GAME_LIMIT],
      );
    });
  }

  async remove(roomId: string): Promise<void> {
    await this.db.query('DELETE FROM game_log WHERE room_id = $1', [roomId]);
  }

  async load(maxIdleMs: number): Promise<SavedGame[]> {
    await this.db.query(
      `DELETE FROM game_log WHERE room_id IN (
         SELECT room_id FROM game_log GROUP BY room_id
         HAVING MAX(at) < NOW() - $1 * INTERVAL '1 millisecond')`,
      [maxIdleMs],
    );
    // Newest game first, so it wins if two saved games share a room code.
    const { rows } = await this.db.query<{ room_id: string; step: number; entry: unknown }>(
      `SELECT room_id, step, entry FROM game_log
       ORDER BY MAX(at) OVER (PARTITION BY room_id) DESC, room_id, step`,
    );
    const games = new Map<string, SavedGame>();
    const broken = new Set<string>();
    for (const row of rows) {
      const game = games.get(row.room_id);
      if (row.step === 0) {
        games.set(row.room_id, { setup: row.entry as GameSetup, moves: [] });
      } else if (game && row.step === game.moves.length + 1) {
        game.moves.push(row.entry as GameMove);
      } else {
        broken.add(row.room_id); // a write was lost: replaying would give a different game
      }
    }
    for (const roomId of broken) {
      games.delete(roomId);
      await this.remove(roomId);
    }
    return [...games.values()];
  }

  private async insert(roomId: string, step: number, entry: unknown): Promise<void> {
    await this.db.query('INSERT INTO game_log (room_id, step, entry) VALUES ($1, $2, $3::jsonb)', [
      roomId,
      step,
      JSON.stringify(entry),
    ]);
  }
}

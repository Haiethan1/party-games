import { challenge24, solve } from '@party-games/challenge24';
import { rngFor, type BotDifficulty, type GameRecord } from '@party-games/game-kit';
import { RoomManager, SqlGameLog } from '@party-games/platform';
import { thirteen, type ThirteenAction } from '@party-games/thirteen';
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

it('shows recorded bot difficulties when listing a game and replays only moves plus points', async () => {
  const db = createPgliteExecutor();
  try {
    await migrate(db);
    const players = ['p1', 'p2'];
    const seed = 'cli-bots-test';
    const config = { rounds: 1 };
    const state = challenge24.init(seed, config, players);
    const action = { type: 'answer' as const, expression: solve(state.hand) };
    const log = [{ actor: 'p1', action, at: 0 }];
    const record = {
      gameId: 'challenge24',
      seed,
      config,
      players,
      bots: { p2: 'hard' },
      log,
    };
    const { rows } = await db.query<{ id: string }>(
      'INSERT INTO finished_games (seed, record) VALUES ($1, $2::jsonb) RETURNING id',
      [seed, JSON.stringify(record)],
    );
    const lines: string[] = [];
    await replayCli(db, undefined, (line) => lines.push(line));
    expect(lines[0]).toContain('bots');
    expect(lines[0]).toContain('p2=hard');
    lines.length = 0;
    await replayCli(db, String(rows[0]!.id), (line) => lines.push(line));
    expect(JSON.parse(lines[0]!)).toEqual(log[0]);
    expect(lines).toHaveLength(log.length + 1);
    expect(lines[log.length]!.startsWith('Points: ')).toBe(true);
  } finally {
    await db.close?.();
  }
});

it('reproduces every logged bot move from an archived thirteen record using recorded difficulties', async () => {
  const db = createPgliteExecutor();
  try {
    await migrate(db);
    const log = new SqlGameLog(db);
    let rngState = 0x9e3779b9;
    const seededRandomBytes = (n: number): Uint8Array => {
      const out = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        rngState = (rngState + 0x6d2b79f5) | 0;
        let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        out[i] = ((t ^ (t >>> 14)) >>> 24) & 0xff;
      }
      return out;
    };
    let clock = 1_700_000_000_000;
    const manager = new RoomManager(
      { thirteen },
      { randomBytes: seededRandomBytes, now: () => clock++ },
    );
    const host = manager.createRoom('thirteen', 'Alice');
    manager.addBot(host.code, host.playerId, 'easy');
    manager.addBot(host.code, host.playerId, 'normal');
    manager.addBot(host.code, host.playerId, 'hard');
    // Pick a seed that does not deal an instant win so bots actually take turns.
    let setup = (() => {
      manager.start(host.code, host.playerId);
      return manager.gameSetup(host.code);
    })();
    while (
      thirteen.isTerminal(
        thirteen.init(
          setup.seed!,
          setup.config as Parameters<typeof thirteen.init>[1],
          setup.players.map((p) => p.id),
        ),
      )
    ) {
      manager.settleIfTerminal(host.code);
      manager.playAgain(host.code, host.playerId);
      manager.start(host.code, host.playerId);
      setup = manager.gameSetup(host.code);
    }
    await log.start(setup);

    let step = 0;
    let botMovesChecked = 0;
    let liveState = thirteen.init(
      setup.seed!,
      setup.config as Parameters<typeof thirteen.init>[1],
      setup.players.map((p) => p.id),
    );
    while (step < 400 && !thirteen.isTerminal(liveState)) {
      const botTurn = manager.nextBotTurn(host.code);
      if (botTurn) {
        const action = botTurn.chooseAction() as ThirteenAction;
        const res = manager.submit(host.code, botTurn.playerId, action, botTurn.version);
        liveState = thirteen.apply(liveState, action, botTurn.playerId, {
          seed: setup.seed!,
          step: botTurn.version,
          at: res.at,
        });
        await log.append(setup.roomId, res.version, {
          playerId: botTurn.playerId,
          action,
          at: res.at,
        });
        step += 1;
        continue;
      }
      const view = manager.viewFor(host.code, host.playerId);
      const legal = thirteen.legalActions(liveState, host.playerId);
      const action = thirteen.bot!(
        view.view as never,
        legal,
        rngFor(setup.seed!, view.version),
        'normal',
      );
      const res = manager.submit(host.code, host.playerId, action, view.version);
      liveState = thirteen.apply(liveState, action, host.playerId, {
        seed: setup.seed!,
        step: view.version,
        at: res.at,
      });
      await log.append(setup.roomId, res.version, {
        playerId: host.playerId,
        action,
        at: res.at,
      });
      step += 1;
    }

    await log.archive(setup.roomId);
    const { rows } = await db.query<{
      record: GameRecord<ThirteenAction> & { gameId: string };
    }>('SELECT record FROM finished_games WHERE seed = $1', [setup.seed]);
    const record = rows[0]!.record;
    expect(record.bots).toEqual({ p2: 'easy', p3: 'normal', p4: 'hard' });

    let state = thirteen.init(
      record.seed,
      record.config as Parameters<typeof thirteen.init>[1],
      record.players,
    );
    for (let version = 0; version < record.log.length; version++) {
      const entry = record.log[version]!;
      const difficulty = record.bots?.[entry.actor] as BotDifficulty | undefined;
      if (difficulty !== undefined) {
        const view = thirteen.viewFor(state, entry.actor);
        const legal = thirteen.legalActions(state, entry.actor);
        const chosen = thirteen.bot!(view, legal, rngFor(record.seed, version), difficulty);
        expect(chosen).toEqual(entry.action);
        botMovesChecked += 1;
      }
      state = thirteen.apply(state, entry.action, entry.actor, {
        seed: record.seed,
        step: version,
        at: entry.at,
      });
    }
    expect(thirteen.isTerminal(state)).toBe(true);
    expect(botMovesChecked).toBeGreaterThan(0);
  } finally {
    await db.close?.();
  }
});

import { describe, expect, it } from 'vitest';
import type { GamePlugin, GameRecord } from './plugin.js';
import { recordGame, replay } from './replay.js';
import { createRng } from './rng.js';

interface CounterState {
  target: number;
  count: number;
  players: string[];
}

type CounterAction = { type: 'inc'; amount: number };

const counterPlugin: GamePlugin<CounterState, CounterAction, CounterState> = {
  id: 'counter',
  minPlayers: 2,
  maxPlayers: 2,
  init: (seed, _config, players) => ({
    target: createRng(seed).int(10) + 1,
    count: 0,
    players: [...players],
  }),
  validate: (state, action, actor) => {
    if (actor === 'system' || !state.players.includes(actor)) {
      return { ok: false, reason: 'invalid actor' };
    }
    if (action.type !== 'inc' || action.amount <= 0) {
      return { ok: false, reason: 'invalid action' };
    }
    return { ok: true };
  },
  apply: (state, action) => {
    if (action.type !== 'inc') {
      return state;
    }
    return { ...state, count: state.count + action.amount };
  },
  legalActions: () => [{ type: 'inc', amount: 1 }],
  isTerminal: (state) => state.count >= state.target,
  viewFor: (state) => state,
  settle: (state) => ({
    [state.players[0] as string]: 0,
    [state.players[1] as string]: 0,
  }),
  secretsOf: () => [],
};

describe('replay', () => {
  it('replays a recorded game to the exact same final state', () => {
    const recorder = recordGame(counterPlugin, 'replay-seed', undefined, ['p1', 'p2']);
    recorder.step('p1', { type: 'inc', amount: 2 }, 100);
    const finalState = recorder.step('p2', { type: 'inc', amount: 3 }, 200);

    const replayed = replay(counterPlugin, recorder.record);
    expect(replayed).toEqual(finalState);
  });

  it('rejects an illegal log entry with the failing step index', () => {
    const badRecord: GameRecord<CounterAction> = {
      seed: 'replay-bad',
      config: undefined,
      players: ['p1', 'p2'],
      log: [
        { actor: 'p1', action: { type: 'inc', amount: 1 }, at: 100 },
        { actor: 'p2', action: { type: 'inc', amount: -5 }, at: 200 },
      ],
    };

    expect(() => replay(counterPlugin, badRecord)).toThrow(/1/);
  });
});

import { describe, expect, it } from 'vitest';
import type { GamePlugin } from '@party-games/game-kit';
import { checkPlugin } from './contract.js';
import {
  highcard,
  type HighCardAction,
  type HighCardState,
  type HighCardView,
} from './reference-plugin.js';

function cloneHighcard(
  overrides: Partial<GamePlugin<HighCardState, HighCardAction, HighCardView>>,
): GamePlugin<HighCardState, HighCardAction, HighCardView> {
  return {
    ...highcard,
    ...overrides,
  };
}

describe('contract canary bugs', () => {
  it('catches view-leaks-secret when viewFor exposes all players cards', () => {
    const leaky = cloneHighcard({
      viewFor(state) {
        return {
          players: [...state.players],
          hands: { ...state.hands },
          ready: { ...state.ready },
          revealed: state.revealed,
          winner: state.winner,
        };
      },
    });

    const failures = checkPlugin(leaky, { games: 5 });
    expect(failures.map((f) => f.code)).toContain('view-leaks-secret');
  });

  it('catches settle-not-zero-sum when settle deltas do not sum to zero', () => {
    const badSettle = cloneHighcard({
      settle(state) {
        const deltas = highcard.settle(state);
        const first = state.players[0];
        if (first) {
          deltas[first] = (deltas[first] ?? 0) + 1;
        }
        return deltas;
      },
    });

    const failures = checkPlugin(badSettle, { games: 5 });
    expect(failures.map((f) => f.code)).toContain('settle-not-zero-sum');
  });

  it('catches init-nondeterministic when init uses Math.random', () => {
    const nondet = cloneHighcard({
      init(seed, config, players) {
        const base = highcard.init(seed, config, players);
        const first = players[0];
        if (first) {
          base.hands[first] = `S${Math.floor(Math.random() * 13) + 2}`;
        }
        return base;
      },
    });

    const failures = checkPlugin(nondet, { games: 5 });
    expect(failures.map((f) => f.code)).toContain('init-nondeterministic');
  });

  it('catches apply-mutates-input when apply mutates input state in place', () => {
    const mutating = cloneHighcard({
      apply(state, action, actor) {
        if (actor !== 'system' && action.type === 'ready') {
          state.ready[actor] = true;
        }
        const allReady = state.players.every((p) => state.ready[p] === true);
        return {
          ...state,
          ready: { ...state.ready },
          revealed: allReady,
        };
      },
    });

    const failures = checkPlugin(mutating, { games: 5 });
    expect(failures.map((f) => f.code)).toContain('apply-mutates-input');
  });

  it('catches garbage-accepted when validate accepts unknown actions', () => {
    const permissive = cloneHighcard({
      validate(state, action, actor, ctx) {
        if ((action as { type: string }).type === '__nope__') {
          return { ok: true };
        }
        return highcard.validate(state, action, actor, ctx);
      },
    });

    const failures = checkPlugin(permissive, { games: 5 });
    expect(failures.map((f) => f.code)).toContain('garbage-accepted');
  });

  it('catches no-termination when game never becomes terminal', () => {
    const endless = cloneHighcard({
      apply(state, action, actor, ctx) {
        const next = highcard.apply(state, action, actor, ctx);
        return {
          ...next,
          revealed: false,
          winner: null,
        };
      },
      isTerminal() {
        return false;
      },
    });

    const failures = checkPlugin(endless, { games: 2, maxSteps: 10 });
    expect(failures.map((f) => f.code)).toContain('no-termination');
  });
});

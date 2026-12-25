import { describe, expect, it } from 'vitest';
import type { GamePlugin, PlayerId } from '@party-games/game-kit';
import { checkPlugin } from './contract.js';
import {
  highcard,
  type HighCardAction,
  type HighCardState,
  type HighCardView,
} from './reference-plugin.js';

interface TurnCardState {
  players: PlayerId[];
  hands: Record<PlayerId, string[]>;
  turn: PlayerId;
  over: boolean;
}

type TurnCardAction = { type: 'play'; card: string };

interface TurnCardView {
  turn: PlayerId;
  ownHand: string[];
  over: boolean;
}

function validateTurnCard(
  state: TurnCardState,
  action: { type: string; card?: unknown },
  actor: PlayerId | 'system',
): { ok: true } | { ok: false; reason: string } {
  if (state.over) {
    return { ok: false, reason: 'Game already finished' };
  }
  if (actor === 'system' || !state.players.includes(actor)) {
    return { ok: false, reason: 'Unknown actor' };
  }
  if (actor !== state.turn) {
    return { ok: false, reason: 'Not your turn' };
  }
  if (action.type !== 'play' || typeof action.card !== 'string') {
    return { ok: false, reason: `Unsupported action: ${action.type}` };
  }
  if (!(state.hands[actor] ?? []).includes(action.card)) {
    return { ok: false, reason: 'Card not in hand' };
  }
  return { ok: true };
}

const turnCard: GamePlugin<TurnCardState, TurnCardAction, TurnCardView> = {
  id: 'turn-card',
  minPlayers: 2,
  maxPlayers: 2,

  init(_seed, _config, players) {
    const p1 = players[0] as PlayerId;
    const p2 = players[1] as PlayerId;
    return {
      players: [...players],
      hands: { [p1]: ['A1', 'A2'], [p2]: ['B1'] },
      turn: p1,
      over: false,
    };
  },

  validate(state, action, actor) {
    return validateTurnCard(state, action, actor);
  },

  apply(state, action, actor) {
    const verdict = validateTurnCard(state, action, actor);
    if (!verdict.ok) {
      throw new Error(verdict.reason);
    }
    const card = (action as TurnCardAction).card;
    const actorHand = (state.hands[actor] ?? []).filter((c) => c !== card);
    const nextHands: Record<PlayerId, string[]> = {
      [state.players[0] as PlayerId]: [...(state.hands[state.players[0] as PlayerId] ?? [])],
      [state.players[1] as PlayerId]: [...(state.hands[state.players[1] as PlayerId] ?? [])],
      [actor]: actorHand,
    };
    const p1 = state.players[0] as PlayerId;
    const p2 = state.players[1] as PlayerId;
    const over = (nextHands[p1]?.length ?? 0) === 0 && (nextHands[p2]?.length ?? 0) === 0;
    const nextTurn = actorHand.length > 0 || over ? state.turn : p2;

    return {
      players: [...state.players],
      hands: nextHands,
      turn: nextTurn,
      over,
    };
  },

  legalActions(state, actor) {
    if (state.over || actor !== state.turn) {
      return [];
    }
    return (state.hands[actor] ?? []).map((card) => ({ type: 'play', card }));
  },

  isTerminal(state) {
    return state.over;
  },

  viewFor(state, player) {
    return {
      turn: state.turn,
      ownHand: [...(state.hands[player] ?? [])],
      over: state.over,
    };
  },

  settle(state) {
    const deltas: Record<PlayerId, number> = {};
    for (const p of state.players) {
      deltas[p] = 0;
    }
    return deltas;
  },

  secretsOf(state, player) {
    return [...(state.hands[player] ?? [])];
  },
};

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

  it('catches out-of-turn-accepted when validate accepts another player action for empty-legal player', () => {
    const outOfTurn = {
      ...turnCard,
      validate(
        state: TurnCardState,
        action: { type: string; card?: unknown },
        actor: PlayerId | 'system',
      ) {
        if (state.over) {
          return { ok: false as const, reason: 'Game already finished' };
        }
        if (actor === 'system' || !state.players.includes(actor)) {
          return { ok: false as const, reason: 'Unknown actor' };
        }
        if (action.type !== 'play' || typeof action.card !== 'string') {
          return { ok: false as const, reason: `Unsupported action: ${action.type}` };
        }
        // Deliberately omits actor === state.turn and hand-ownership checks
        return { ok: true as const };
      },
    };

    const failures = checkPlugin(outOfTurn, { games: 3 });
    expect(failures.map((f) => f.code)).toContain('out-of-turn-accepted');
  });

  it('catches out-of-turn-accepted when active player validate accepts another player card', () => {
    const anyHand: GamePlugin<TurnCardState, TurnCardAction, TurnCardView> = {
      ...turnCard,
      init(seed, config, players) {
        const base = turnCard.init(seed, config, players);
        const p1 = players[0] as PlayerId;
        return { ...base, hands: { ...base.hands, [p1]: ['A1'] } };
      },
      validate(state, action, actor) {
        if (state.over) {
          return { ok: false, reason: 'Game already finished' };
        }
        if (actor === 'system' || !state.players.includes(actor)) {
          return { ok: false, reason: 'Unknown actor' };
        }
        if (actor !== state.turn) {
          return { ok: false, reason: 'Not your turn' };
        }
        if (action.type !== 'play' || typeof action.card !== 'string') {
          return { ok: false, reason: `Unsupported action: ${action.type}` };
        }
        // Deliberately omits hand-ownership check while keeping turn check
        return { ok: true };
      },
    };

    const failures = checkPlugin(anyHand, { games: 3 });
    expect(failures.map((f) => f.code)).toContain('out-of-turn-accepted');
  });

  it('catches stale-accepted when validate accepts a card the player no longer holds', () => {
    const staleHand = {
      ...turnCard,
      validate(
        state: TurnCardState,
        action: { type: string; card?: unknown },
        actor: PlayerId | 'system',
      ) {
        if (state.over) {
          return { ok: false as const, reason: 'Game already finished' };
        }
        if (actor === 'system' || !state.players.includes(actor)) {
          return { ok: false as const, reason: 'Unknown actor' };
        }
        if (actor !== state.turn) {
          return { ok: false as const, reason: 'Not your turn' };
        }
        if (action.type !== 'play' || typeof action.card !== 'string') {
          return { ok: false as const, reason: `Unsupported action: ${action.type}` };
        }
        // Deliberately omits card-ownership check so previously played cards stay accepted
        return { ok: true as const };
      },
    };

    const failures = checkPlugin(staleHand, { games: 3 });
    expect(failures.map((f) => f.code)).toContain('stale-accepted');
  });

  it('catches stale-accepted even when the actor draws a new card after playing', () => {
    interface DrawState extends TurnCardState {
      deck: string[];
    }
    const drawPlugin: GamePlugin<DrawState, TurnCardAction, TurnCardView> = {
      ...turnCard,
      init(seed, config, players) {
        const base = turnCard.init(seed, config, players);
        const p1 = players[0] as PlayerId;
        return { ...base, hands: { ...base.hands, [p1]: ['A1'] }, deck: ['D1'] };
      },
      validate(state, action, actor) {
        if (state.over) {
          return { ok: false, reason: 'Game already finished' };
        }
        if (actor === 'system' || !state.players.includes(actor)) {
          return { ok: false, reason: 'Unknown actor' };
        }
        if (actor !== state.turn) {
          return { ok: false, reason: 'Not your turn' };
        }
        if (action.type !== 'play' || typeof action.card !== 'string') {
          return { ok: false, reason: `Unsupported action: ${action.type}` };
        }
        // Deliberately omits card-ownership check
        return { ok: true };
      },
      apply(state, action, actor) {
        const verdict = drawPlugin.validate(state, action, actor, { seed: '', step: 0, at: 0 });
        if (!verdict.ok) {
          throw new Error(verdict.reason);
        }
        const card = (action as TurnCardAction).card;
        const drawn = state.deck[0];
        const nextDeck = drawn ? state.deck.slice(1) : [];
        const actorHand = (state.hands[actor] ?? []).filter((c) => c !== card);
        if (drawn) {
          actorHand.push(drawn);
        }
        const p1 = state.players[0] as PlayerId;
        const p2 = state.players[1] as PlayerId;
        const nextHands: Record<PlayerId, string[]> = {
          [p1]: [...(state.hands[p1] ?? [])],
          [p2]: [...(state.hands[p2] ?? [])],
          [actor]: actorHand,
        };
        const over = (nextHands[p1]?.length ?? 0) === 0 && (nextHands[p2]?.length ?? 0) === 0;
        const nextTurn = actorHand.length > 0 || over ? state.turn : p2;
        return {
          players: [...state.players],
          hands: nextHands,
          deck: nextDeck,
          turn: nextTurn,
          over,
        };
      },
    };

    const failures = checkPlugin(drawPlugin, { games: 3 });
    expect(failures.map((f) => f.code)).toContain('stale-accepted');
  });

  it('catches stale-accepted when validate accepts a previously legal action at terminal state', () => {
    const terminalAccepting = cloneHighcard({
      validate(state, action, actor, ctx) {
        if (state.revealed && actor === state.players[0] && action.type === 'ready') {
          return { ok: true };
        }
        return highcard.validate(state, action, actor, ctx);
      },
    });

    const failures = checkPlugin(terminalAccepting, { games: 3 });
    // The mid-game check raises the same code, so pin the terminal one by its message.
    expect(failures.map((f) => `${f.code} ${f.message}`)).toContainEqual(
      expect.stringContaining('stale-accepted terminal state'),
    );
  });
});

describe('spectator view canary', () => {
  it('catches a game that hides hands from players but not from onlookers', () => {
    const leaky: GamePlugin<HighCardState, HighCardAction, HighCardView> = {
      ...highcard,
      viewFor: (state, player) =>
        state.players.includes(player)
          ? highcard.viewFor(state, player)
          : { ...highcard.viewFor(state, player), hands: { ...state.hands } },
    };

    const failures = checkPlugin(leaky, { games: 3 });

    expect(failures).toContainEqual(
      expect.objectContaining({
        code: 'view-leaks-secret',
        message: expect.stringContaining('spectator'),
      }),
    );
  });
});

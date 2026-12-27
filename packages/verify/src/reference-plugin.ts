import { createRng, type GamePlugin, type PlayerId } from '@party-games/game-kit';

export interface HighCardState {
  players: PlayerId[];
  hands: Record<PlayerId, string>;
  ready: Record<PlayerId, boolean>;
  revealed: boolean;
  winner: PlayerId | null;
}

export type HighCardAction = { type: 'ready' };

export interface HighCardView {
  players: PlayerId[];
  hands: Record<PlayerId, string | null>;
  ready: Record<PlayerId, boolean>;
  revealed: boolean;
  winner: PlayerId | null;
}

const SUITS = ['C', 'D', 'H', 'S'] as const;
const SUIT_RANK: Record<string, number> = { C: 0, D: 1, H: 2, S: 3 };
const DECK: readonly string[] = SUITS.flatMap((suit) =>
  Array.from({ length: 13 }, (_, idx) => `${suit}${idx + 2}`),
);

function cardScore(cardId: string): number {
  const suit = cardId[0] ?? 'C';
  const rank = Number(cardId.slice(1));
  return rank * 4 + (SUIT_RANK[suit] ?? 0);
}

function pickWinner(players: readonly PlayerId[], hands: Record<PlayerId, string>): PlayerId {
  let bestPlayer = players[0] as PlayerId;
  let bestScore = -1;
  for (const p of players) {
    const card = hands[p];
    if (!card) {
      continue;
    }
    const score = cardScore(card);
    if (score > bestScore) {
      bestScore = score;
      bestPlayer = p;
    }
  }
  return bestPlayer;
}

function validateHighcard(
  state: HighCardState,
  action: { type: string },
  actor: PlayerId | 'system',
): { ok: true } | { ok: false; reason: string } {
  if (actor === 'system' || !state.players.includes(actor)) {
    return { ok: false, reason: 'Unknown actor' };
  }
  if (state.revealed) {
    return { ok: false, reason: 'Game already finished' };
  }
  if (action.type !== 'ready') {
    return { ok: false, reason: `Unsupported action: ${action.type}` };
  }
  if (state.ready[actor]) {
    return { ok: false, reason: 'Player already ready' };
  }
  return { ok: true };
}

export const highcard: GamePlugin<HighCardState, HighCardAction, HighCardView> = {
  id: 'highcard',
  minPlayers: 2,
  maxPlayers: 4,

  init(seed, _config, players) {
    if (players.length < 2 || players.length > 4) {
      throw new RangeError(`highcard requires 2-4 players, got ${players.length}`);
    }
    const unique = new Set(players);
    if (unique.size !== players.length) {
      throw new Error('highcard requires unique player ids');
    }

    const deck = createRng(seed).shuffle(DECK);
    const hands: Record<PlayerId, string> = {};
    const ready: Record<PlayerId, boolean> = {};
    for (let i = 0; i < players.length; i++) {
      const p = players[i] as PlayerId;
      hands[p] = deck[i] as string;
      ready[p] = false;
    }

    return {
      players: [...players],
      hands,
      ready,
      revealed: false,
      winner: null,
    };
  },

  validate(state, action, actor) {
    return validateHighcard(state, action, actor);
  },

  apply(state, action, actor) {
    const verdict = validateHighcard(state, action, actor);
    if (!verdict.ok) {
      throw new Error(verdict.reason);
    }

    const nextReady: Record<PlayerId, boolean> = { ...state.ready, [actor]: true };
    const allReady = state.players.every((p) => nextReady[p] === true);
    const winner = allReady ? pickWinner(state.players, state.hands) : null;

    return {
      players: [...state.players],
      hands: { ...state.hands },
      ready: nextReady,
      revealed: allReady,
      winner,
    };
  },

  legalActions(state, actor) {
    if (state.revealed || !state.players.includes(actor) || state.ready[actor]) {
      return [];
    }
    return [{ type: 'ready' }];
  },

  isTerminal(state) {
    return state.revealed;
  },

  viewFor(state, player) {
    const visibleHands: Record<PlayerId, string | null> = {};
    for (const p of state.players) {
      visibleHands[p] = state.revealed || p === player ? (state.hands[p] ?? null) : null;
    }
    return {
      players: [...state.players],
      hands: visibleHands,
      ready: { ...state.ready },
      revealed: state.revealed,
      winner: state.winner,
    };
  },

  settle(state) {
    if (!state.revealed || !state.winner) {
      throw new Error('Cannot settle before terminal state');
    }
    const n = state.players.length;
    const deltas: Record<PlayerId, number> = {};
    for (const p of state.players) {
      deltas[p] = p === state.winner ? n - 1 : -1;
    }
    return deltas;
  },

  secretsOf(state, player) {
    if (state.revealed || !state.players.includes(player)) {
      return [];
    }
    const card = state.hands[player];
    return card ? [card] : [];
  },
};

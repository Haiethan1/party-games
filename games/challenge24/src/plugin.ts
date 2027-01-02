import {
  stakeAll,
  newPool,
  refundPool,
  rngFor,
  takePool,
  type GamePlugin,
  type PlayerId,
  type SystemAction,
  type ValidationResult,
} from '@party-games/game-kit';
import { dealHand } from './deal.js';
import { checkAnswer } from './expression.js';
import { solve } from './solver.js';

export interface Challenge24Config {
  rounds?: number;
  maxNumber?: number;
}

export interface Challenge24State {
  players: PlayerId[];
  seed: string;
  round: number;
  rounds: number;
  maxNumber: number;
  hand: number[];
  wins: Record<PlayerId, number>;
  /** Everyone puts 1 point in per hand; an unsolved hand's pool carries to the next. */
  pool: number;
  /** Net points per player so far, with the pool on the table counted as already paid in. */
  balance: Record<PlayerId, number>;
  /** Outcome of the most recently finished round; omitted before round 1 completes. */
  lastRound?: { winner: PlayerId | null; expression: string | null };
  over: boolean;
}

export type Challenge24Action = {
  type: 'answer';
  expression: string;
};

export interface Challenge24View {
  players: PlayerId[];
  round: number;
  rounds: number;
  hand: number[];
  wins: Record<PlayerId, number>;
  /** Points in the pool for the current hand. */
  pool: number;
  /** Outcome of the most recently finished round; omitted before round 1 completes. */
  lastRound?: { winner: PlayerId | null; expression: string | null };
  over: boolean;
}

const DEFAULT_ROUNDS = 10;
const MAX_ROUNDS = 100;
const DEFAULT_MAX_NUMBER = 9;
const MIN_MAX_NUMBER = 3;
const MAX_MAX_NUMBER = 13;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;

function validateAction(
  state: Challenge24State,
  action: Challenge24Action | SystemAction,
  actor: PlayerId | 'system',
): ValidationResult {
  if (state.over) {
    return { ok: false, reason: 'Game is already over' };
  }
  if (action === null || typeof action !== 'object') {
    return { ok: false, reason: 'Malformed action' };
  }

  if (actor === 'system') {
    if (action.type !== 'system/timeout') {
      return { ok: false, reason: `Unsupported system action: ${String(action.type)}` };
    }
    return { ok: true };
  }

  if (!state.players.includes(actor)) {
    return { ok: false, reason: 'Unknown actor' };
  }

  if (action.type !== 'answer') {
    return { ok: false, reason: `Unsupported action: ${String(action.type)}` };
  }

  const expr = (action as { expression?: unknown }).expression;
  if (typeof expr !== 'string') {
    return { ok: false, reason: 'Answer expression must be a string' };
  }

  return checkAnswer(expr, state.hand);
}

export const challenge24: GamePlugin<
  Challenge24State,
  Challenge24Action,
  Challenge24View,
  Challenge24Config
> = {
  id: 'challenge24',
  turnTimeout: true,
  minPlayers: MIN_PLAYERS,
  maxPlayers: MAX_PLAYERS,

  validateConfig(config) {
    // RoomManager has already checked this is a plain object.
    const obj = config as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (key !== 'rounds' && key !== 'maxNumber') {
        throw new RangeError(`Unknown challenge24 config key: ${key}`);
      }
    }
    if (obj['rounds'] !== undefined) {
      const rounds = obj['rounds'];
      if (
        typeof rounds !== 'number' ||
        !Number.isInteger(rounds) ||
        rounds < 1 ||
        rounds > MAX_ROUNDS
      ) {
        throw new RangeError(`rounds must be an integer 1..${MAX_ROUNDS}, got ${String(rounds)}`);
      }
    }
    if (obj['maxNumber'] !== undefined) {
      const maxNumber = obj['maxNumber'];
      if (
        typeof maxNumber !== 'number' ||
        !Number.isInteger(maxNumber) ||
        maxNumber < MIN_MAX_NUMBER ||
        maxNumber > MAX_MAX_NUMBER
      ) {
        throw new RangeError(
          `maxNumber must be an integer ${MIN_MAX_NUMBER}..${MAX_MAX_NUMBER}, got ${String(maxNumber)}`,
        );
      }
    }
  },

  init(seed, config, players) {
    if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
      throw new RangeError(
        `challenge24 requires ${MIN_PLAYERS}-${MAX_PLAYERS} players, got ${players.length}`,
      );
    }
    if (players.includes('system')) {
      throw new Error("Player id cannot be 'system'");
    }
    if (new Set(players).size !== players.length) {
      throw new Error('challenge24 requires unique player ids');
    }

    const rounds = config?.rounds ?? DEFAULT_ROUNDS;
    const maxNumber = config?.maxNumber ?? DEFAULT_MAX_NUMBER;
    if (!Number.isInteger(rounds) || rounds < 1) {
      throw new RangeError(`rounds must be a positive integer, got ${rounds}`);
    }
    if (!Number.isInteger(maxNumber) || maxNumber < 3) {
      throw new RangeError(`maxNumber must be an integer >= 3, got ${maxNumber}`);
    }

    const wins: Record<PlayerId, number> = {};
    for (const p of players) {
      wins[p] = 0;
    }

    return {
      players: [...players],
      seed,
      round: 0,
      rounds,
      maxNumber,
      hand: dealHand(rngFor(seed, 0), maxNumber),
      wins,
      ...stakeAll(newPool(players)),
      over: false,
    };
  },

  validate(state, action, actor) {
    return validateAction(state, action, actor);
  },

  apply(state, action, actor) {
    const verdict = validateAction(state, action, actor);
    if (!verdict.ok) {
      throw new Error(verdict.reason);
    }

    const nextWins: Record<PlayerId, number> = { ...state.wins };
    if (actor !== 'system') {
      nextWins[actor] = (nextWins[actor] ?? 0) + 1;
    }

    // The first correct answer takes the pool; a timeout leaves it to carry over.
    const settled = actor === 'system' ? state : takePool(state, actor);
    const lastRound =
      actor === 'system'
        ? { winner: null, expression: null }
        : { winner: actor, expression: (action as Challenge24Action).expression };
    const nextRound = state.round + 1;
    const over = nextRound >= state.rounds;
    const nextHand = over ? [] : dealHand(rngFor(state.seed, nextRound), state.maxNumber);
    const next = over ? settled : stakeAll(settled);

    return {
      players: [...state.players],
      seed: state.seed,
      round: nextRound,
      rounds: state.rounds,
      maxNumber: state.maxNumber,
      hand: nextHand,
      wins: nextWins,
      pool: next.pool,
      balance: next.balance,
      lastRound,
      over,
    };
  },

  legalActions(state, actor) {
    if (state.over || !state.players.includes(actor)) {
      return [];
    }
    const expression = solve(state.hand);
    if (expression === null) {
      return [];
    }
    return [{ type: 'answer', expression }];
  },

  isTerminal(state) {
    return state.over;
  },

  viewFor(state) {
    const view: Challenge24View = {
      players: [...state.players],
      round: state.round,
      rounds: state.rounds,
      hand: [...state.hand],
      wins: { ...state.wins },
      pool: state.pool,
      over: state.over,
    };
    if (state.lastRound !== undefined) {
      view.lastRound = { ...state.lastRound };
    }
    return view;
  },

  settle(state) {
    if (!state.over) {
      throw new Error('Cannot settle before terminal state');
    }
    // Whatever nobody won on the last hands goes back to the players.
    return refundPool(state).balance;
  },

  secretsOf() {
    return [];
  },
};

import type { Rng } from './rng.js';

export type PlayerId = string;

export interface Ctx {
  seed: string;
  step: number;
  /** Milliseconds supplied by the server clock, never read inside rules. */
  at: number;
}

export type SystemAction = {
  type: 'system/timeout' | 'system/disconnect' | 'system/reconnect' | 'system/abandon';
  player?: PlayerId;
};

export type ValidationResult = { ok: true } | { ok: false; reason: string };

export const BOT_DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type BotDifficulty = (typeof BOT_DIFFICULTIES)[number];

/** The id `viewFor` is given for an onlooker without a seat; its view must hold public state only. */
export const SPECTATOR_ID: PlayerId = 'spectator';

export interface GamePlugin<State, Action extends { type: string }, View, Config = unknown> {
  id: string;
  minPlayers: number;
  maxPlayers: number;
  /** Optional config validator called at room creation; throws on invalid config. */
  validateConfig?(config: unknown): void;
  init(seed: string, config: Config, players: PlayerId[]): State;
  validate(
    state: State,
    action: Action | SystemAction,
    actor: PlayerId | 'system',
    ctx: Ctx,
  ): ValidationResult;
  /** Pure state transition; must not mutate the input state. */
  apply(state: State, action: Action | SystemAction, actor: PlayerId | 'system', ctx: Ctx): State;
  legalActions(state: State, actor: PlayerId): Action[];
  isTerminal(state: State): boolean;
  viewFor(state: State, player: PlayerId): View;
  /** Integer point deltas summing to 0; only valid when terminal. */
  settle(state: State): Record<PlayerId, number>;
  /** Who leads the next game in the same lobby; setting it opts into `config.leader`. */
  winnerOf?(state: State): PlayerId | undefined;
  /** Strings only this player may see (e.g. card ids); [] if none. */
  secretsOf(state: State, player: PlayerId): string[];
  /** True if `system/timeout` passes a stalled turn, so rooms may run a turn timer. */
  turnTimeout?: boolean;
  /** Extra time added to the first turn of a timed game. */
  firstTurnExtraMs?: number;
  /** Optional bot action selector using only the bot's own view and legal actions. */
  bot?: (view: View, legalActions: Action[], rng: Rng, difficulty?: BotDifficulty) => Action;
}

export interface GameRecord<Action> {
  seed: string;
  config: unknown;
  players: PlayerId[];
  /** Bot seat difficulties recorded at archive time for reproducible replays. */
  bots?: Record<PlayerId, BotDifficulty>;
  log: { actor: PlayerId | 'system'; action: Action | SystemAction; at: number }[];
}

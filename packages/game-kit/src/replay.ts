import type { Ctx, GamePlugin, GameRecord, PlayerId, SystemAction } from './plugin.js';

/** Deterministically replay a recorded game from init through its action log. */
export function replay<State, Action extends { type: string }, View, Config>(
  plugin: GamePlugin<State, Action, View, Config>,
  record: GameRecord<Action>,
): State {
  let state = plugin.init(record.seed, record.config as Config, record.players);

  for (let i = 0; i < record.log.length; i++) {
    const entry = record.log[i];
    if (!entry) {
      continue;
    }
    const ctx: Ctx = { seed: record.seed, step: i, at: entry.at };
    const verdict = plugin.validate(state, entry.action, entry.actor, ctx);
    if (!verdict.ok) {
      throw new Error(`Replay failed at log index ${i}: ${verdict.reason}`);
    }
    state = plugin.apply(state, entry.action, entry.actor, ctx);
  }

  return state;
}

export interface GameRecorder<State, Action extends { type: string }> {
  readonly record: GameRecord<Action>;
  state(): State;
  step(actor: PlayerId | 'system', action: Action | SystemAction, at: number): State;
}

/** Initialize a plugin game and record validated steps into a GameRecord. */
export function recordGame<State, Action extends { type: string }, View, Config>(
  plugin: GamePlugin<State, Action, View, Config>,
  seed: string,
  config: Config,
  players: PlayerId[],
): GameRecorder<State, Action> {
  let current = plugin.init(seed, config, [...players]);
  const record: GameRecord<Action> = {
    seed,
    config,
    players: [...players],
    log: [],
  };

  return {
    record,
    state: () => current,
    step: (actor, action, at) => {
      const ctx: Ctx = { seed, step: record.log.length, at };
      const verdict = plugin.validate(current, action, actor, ctx);
      if (!verdict.ok) {
        throw new Error(`Action rejected at step ${record.log.length}: ${verdict.reason}`);
      }
      current = plugin.apply(current, action, actor, ctx);
      record.log.push({ actor, action, at });
      return current;
    },
  };
}

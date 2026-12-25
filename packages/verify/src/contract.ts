import {
  SPECTATOR_ID,
  createRng,
  replay,
  type Ctx,
  type GamePlugin,
  type GameRecord,
  type PlayerId,
  type SystemAction,
} from '@party-games/game-kit';

export type ContractFailure = {
  code: string;
  message: string;
  seed?: string;
};

export interface ContractOptions {
  /** Number of fuzz games; defaults to FUZZ_GAMES env var or 200. */
  games?: number;
  /** Extra fuzz game numbers to run besides 0..games-1 (saved regressions). */
  replayGames?: number[];
  /** Maximum steps per fuzz game before reporting no-termination; defaults to 2000. */
  maxSteps?: number;
  config?: unknown;
  playerCounts?: number[];
  /** legalActions does not list every valid action, so the mid-game stale check is skipped. */
  partialLegalActions?: boolean;
}

const MAX_FAILURES = 20;
const BASE_TIMESTAMP_MS = 1_700_000_000_000;

function defaultGamesCount(): number {
  const raw = typeof process !== 'undefined' ? process.env['FUZZ_GAMES'] : undefined;
  if (raw !== undefined) {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 200;
}

function resolvePlayerCounts(
  minPlayers: number,
  maxPlayers: number,
  explicit?: number[],
): number[] {
  if (explicit && explicit.length > 0) {
    return explicit;
  }
  if (maxPlayers - minPlayers <= 10) {
    const counts: number[] = [];
    for (let c = minPlayers; c <= maxPlayers; c++) {
      counts.push(c);
    }
    return counts;
  }
  const mid = Math.floor((minPlayers + maxPlayers) / 2);
  return Array.from(new Set([minPlayers, mid, maxPlayers]));
}

function makePlayers(count: number): PlayerId[] {
  return Array.from({ length: count }, (_, idx) => `p${idx + 1}`);
}

function makeOutsiderId(players: readonly PlayerId[]): PlayerId {
  let candidate = '__outsider__';
  while (players.includes(candidate)) {
    candidate += '_';
  }
  return candidate;
}

/**
 * Pure contract checker for GamePlugin implementations.
 * Runs deterministic checks and seeded fuzz games without importing any test runner.
 */
/** Every string/number leaf and object key in a view, for exact-match secret checks (no substring false positives like "2" in "p2"). */
export function viewLeaves(view: unknown, out: Set<string> = new Set<string>()): Set<string> {
  if (typeof view === 'string') {
    out.add(view);
  } else if (typeof view === 'number' || typeof view === 'boolean') {
    out.add(String(view));
  } else if (Array.isArray(view)) {
    for (const v of view) viewLeaves(v, out);
  } else if (view !== null && typeof view === 'object') {
    for (const [k, v] of Object.entries(view)) {
      out.add(k);
      viewLeaves(v, out);
    }
  }
  return out;
}

export function checkPlugin<State, Action extends { type: string }, View, Config = unknown>(
  plugin: GamePlugin<State, Action, View, Config>,
  opts?: ContractOptions,
): ContractFailure[] {
  const games = opts?.games ?? defaultGamesCount();
  const maxSteps = opts?.maxSteps ?? 2000;
  const counts = resolvePlayerCounts(plugin.minPlayers, plugin.maxPlayers, opts?.playerCounts);
  const config = opts?.config as Config;
  const failures: ContractFailure[] = [];

  const recordFailure = (code: string, message: string, seed: string): boolean => {
    if (failures.length < MAX_FAILURES) {
      failures.push({ code, message, seed });
    }
    return failures.length >= MAX_FAILURES;
  };

  const gameNumbers = new Set([...Array(games).keys(), ...(opts?.replayGames ?? [])]);
  for (const g of gameNumbers) {
    if (failures.length >= MAX_FAILURES) {
      break;
    }

    const seed = `fuzz-${g}`;
    const rng = createRng(seed);
    const playerCount = counts[g % counts.length] ?? plugin.minPlayers;
    const players = makePlayers(playerCount);
    const outsider = makeOutsiderId(players);

    const s1 = plugin.init(seed, config, [...players]);
    const s2 = plugin.init(seed, config, [...players]);
    if (JSON.stringify(s1) !== JSON.stringify(s2)) {
      if (
        recordFailure(
          'init-nondeterministic',
          `init() produced different states for identical seed, config, and players`,
          seed,
        )
      ) {
        return failures;
      }
      continue;
    }

    let state = s1;
    const record: GameRecord<Action> = {
      seed,
      config,
      players: [...players],
      log: [],
    };

    const checkSecrets = (st: State, stepIndex: number): boolean => {
      const secretsByPlayer = new Map<PlayerId, Set<string>>();
      const viewLeavesByPlayer = new Map<PlayerId, Set<string>>();
      for (const p of players) {
        secretsByPlayer.set(p, new Set(plugin.secretsOf(st, p)));
        viewLeavesByPlayer.set(p, viewLeaves(plugin.viewFor(st, p)));
      }
      for (const p of players) {
        const viewLeafSet = viewLeavesByPlayer.get(p) ?? new Set<string>();
        const ownSecrets = secretsByPlayer.get(p) ?? new Set<string>();
        for (const q of players) {
          if (p === q) {
            continue;
          }
          const qSecrets = secretsByPlayer.get(q) ?? new Set<string>();
          for (const secret of qSecrets) {
            if (secret.length > 0 && !ownSecrets.has(secret) && viewLeafSet.has(secret)) {
              recordFailure(
                'view-leaks-secret',
                `step ${stepIndex}: viewFor(${p}) contains secret "${secret}" of ${q}`,
                seed,
              );
              return true;
            }
          }
        }
      }
      const publicLeaves = viewLeaves(plugin.viewFor(st, SPECTATOR_ID));
      for (const [q, qSecrets] of secretsByPlayer) {
        for (const secret of qSecrets) {
          if (secret.length > 0 && publicLeaves.has(secret)) {
            recordFailure(
              'view-leaks-secret',
              `step ${stepIndex}: spectator view contains secret "${secret}" of ${q}`,
              seed,
            );
            return true;
          }
        }
      }
      if (plugin.legalActions(st, SPECTATOR_ID).length > 0) {
        recordFailure('garbage-accepted', `step ${stepIndex}: spectator has legal actions`, seed);
        return true;
      }
      return false;
    };

    if (checkSecrets(state, 0)) {
      if (failures.length >= MAX_FAILURES) {
        return failures;
      }
      continue;
    }

    let abortedGame = false;
    const seenLegalActions = new Map<string, Action>();
    const latest = new Map<PlayerId, { action: Action; key: string }[]>();

    for (let step = 0; step < maxSteps && !plugin.isTerminal(state); step++) {
      const at = BASE_TIMESTAMP_MS + step * 1000;
      const ctx: Ctx = { seed, step, at };

      const perPlayerActions: { player: PlayerId; actions: Action[] }[] = [];
      const currentActionsByPlayer = new Map<PlayerId, { action: Action; key: string }[]>();
      const currentKeysByPlayer = new Map<PlayerId, Set<string>>();
      let firstLegalAction: Action | undefined;

      for (const p of players) {
        const actions = plugin.legalActions(state, p);
        const keyedActions: { action: Action; key: string }[] = [];
        const actionKeys = new Set<string>();
        for (const action of actions) {
          firstLegalAction ??= action;
          const actionKey = JSON.stringify(action);
          keyedActions.push({ action, key: actionKey });
          actionKeys.add(actionKey);
          if (!seenLegalActions.has(actionKey)) {
            seenLegalActions.set(actionKey, action);
          }
          const verdict = plugin.validate(state, action, p, ctx);
          if (!verdict.ok) {
            recordFailure(
              'legal-action-rejected',
              `step ${step}: legal action ${JSON.stringify(action)} for ${p} rejected: ${verdict.reason}`,
              seed,
            );
            abortedGame = true;
            break;
          }
          const beforeJson = JSON.stringify(state);
          try {
            plugin.apply(state, action, p, ctx);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            recordFailure(
              'legal-action-rejected',
              `step ${step}: apply threw on legal action ${JSON.stringify(action)} for ${p}: ${msg}`,
              seed,
            );
            abortedGame = true;
            break;
          }
          if (JSON.stringify(state) !== beforeJson) {
            recordFailure(
              'apply-mutates-input',
              `step ${step}: apply mutated input state for ${p} on ${JSON.stringify(action)}`,
              seed,
            );
            abortedGame = true;
            break;
          }
        }
        if (abortedGame) {
          break;
        }
        currentKeysByPlayer.set(p, actionKeys);
        if (actions.length > 0) {
          perPlayerActions.push({ player: p, actions });
          currentActionsByPlayer.set(p, keyedActions);
          latest.set(p, keyedActions);
        }
      }

      if (abortedGame) {
        break;
      }

      // Garbage checks: unknown action type and unknown actor
      const bogusAction = { type: '__nope__' } as unknown as Action;
      const bogusActorTarget = perPlayerActions[0]?.player ?? players[0] ?? 'p1';
      const bogusTypeVerdict = plugin.validate(state, bogusAction, bogusActorTarget, ctx);
      if (bogusTypeVerdict.ok) {
        recordFailure(
          'garbage-accepted',
          `step ${step}: validate accepted unknown action {type:"__nope__"}`,
          seed,
        );
        abortedGame = true;
        break;
      }

      const outsiderAction = firstLegalAction ?? bogusAction;
      const outsiderVerdict = plugin.validate(state, outsiderAction, outsider, ctx);
      if (outsiderVerdict.ok) {
        recordFailure(
          'garbage-accepted',
          `step ${step}: validate accepted actor "${outsider}" not in players`,
          seed,
        );
        abortedGame = true;
        break;
      }

      // Out-of-turn check: reject other players' legal actions not in p's current legalActions
      const sourceByPlayer = opts?.partialLegalActions ? currentActionsByPlayer : latest;
      for (const p of players) {
        const pKeys = currentKeysByPlayer.get(p) ?? new Set<string>();
        if (opts?.partialLegalActions && pKeys.size > 0) {
          continue;
        }
        for (const [q, qActions] of sourceByPlayer) {
          if (q === p) {
            continue;
          }
          for (const { action, key } of qActions) {
            if (pKeys.has(key)) {
              continue;
            }
            if (plugin.validate(state, action, p, ctx).ok) {
              recordFailure(
                'out-of-turn-accepted',
                `step ${step}: validate accepted ${q}'s action ${key} for ${p}`,
                seed,
              );
              abortedGame = true;
              break;
            }
          }
          if (abortedGame) {
            break;
          }
        }
        if (abortedGame) {
          break;
        }
      }
      if (abortedGame) {
        break;
      }

      // Pick a step action: occasional system action if accepted, else random legal player action
      let chosenActor: PlayerId | 'system' | undefined;
      let chosenAction: Action | SystemAction | undefined;

      if (rng.int(10) === 0 || perPlayerActions.length === 0) {
        const sysTypes: ('system/timeout' | 'system/disconnect')[] = [
          'system/timeout',
          'system/disconnect',
        ];
        const sysType = rng.pick(sysTypes);
        const candidates: SystemAction[] = [
          { type: sysType, player: rng.pick(players) },
          { type: sysType },
        ];
        for (const candidate of candidates) {
          if (plugin.validate(state, candidate, 'system', ctx).ok) {
            chosenActor = 'system';
            chosenAction = candidate;
            break;
          }
        }
      }

      if (chosenActor === undefined || chosenAction === undefined) {
        if (perPlayerActions.length === 0) {
          // Try all system actions as fallback before declaring non-termination
          const fallbackCandidates: SystemAction[] = [
            { type: 'system/timeout', player: players[0] ?? 'p1' },
            { type: 'system/timeout' },
            { type: 'system/disconnect', player: players[0] ?? 'p1' },
            { type: 'system/disconnect' },
          ];
          for (const candidate of fallbackCandidates) {
            if (plugin.validate(state, candidate, 'system', ctx).ok) {
              chosenActor = 'system';
              chosenAction = candidate;
              break;
            }
          }
        } else {
          const group = rng.pick(perPlayerActions);
          chosenActor = group.player;
          chosenAction = rng.pick(group.actions);
        }
      }

      if (chosenActor === undefined || chosenAction === undefined) {
        recordFailure(
          'no-termination',
          `step ${step}: no legal actions or accepted system actions before terminal state`,
          seed,
        );
        abortedGame = true;
        break;
      }

      const beforeJson = JSON.stringify(state);
      let nextState: State;
      try {
        nextState = plugin.apply(state, chosenAction, chosenActor, ctx);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        recordFailure(
          'legal-action-rejected',
          `step ${step}: apply threw on ${chosenActor} action ${JSON.stringify(chosenAction)}: ${msg}`,
          seed,
        );
        abortedGame = true;
        break;
      }

      if (JSON.stringify(state) !== beforeJson) {
        recordFailure(
          'apply-mutates-input',
          `step ${step}: apply mutated input state on ${chosenActor} action`,
          seed,
        );
        abortedGame = true;
        break;
      }

      state = nextState;
      record.log.push({ actor: chosenActor, action: chosenAction, at });

      if (checkSecrets(state, step + 1)) {
        abortedGame = true;
        break;
      }

      if (!opts?.partialLegalActions && chosenActor !== 'system') {
        const nextCtx: Ctx = { seed, step: step + 1, at: BASE_TIMESTAMP_MS + (step + 1) * 1000 };
        const currentActions = plugin.legalActions(state, chosenActor);
        const prevActionJson = JSON.stringify(chosenAction);
        const stillLegal = currentActions.some((a) => JSON.stringify(a) === prevActionJson);
        if (!stillLegal && plugin.validate(state, chosenAction, chosenActor, nextCtx).ok) {
          recordFailure(
            'stale-accepted',
            `step ${step + 1}: validate accepted stale action ${prevActionJson} for ${chosenActor}`,
            seed,
          );
          abortedGame = true;
          break;
        }
      }
    }

    if (abortedGame) {
      continue;
    }

    if (!plugin.isTerminal(state)) {
      recordFailure('no-termination', `game did not terminate within ${maxSteps} steps`, seed);
      continue;
    }

    const terminalCtx: Ctx = {
      seed,
      step: record.log.length,
      at: BASE_TIMESTAMP_MS + record.log.length * 1000,
    };
    for (const action of seenLegalActions.values()) {
      for (const p of players) {
        if (plugin.validate(state, action, p, terminalCtx).ok) {
          recordFailure(
            'stale-accepted',
            `terminal state: validate accepted previously legal action ${JSON.stringify(action)} for ${p}`,
            seed,
          );
          abortedGame = true;
          break;
        }
      }
      if (abortedGame) {
        break;
      }
    }
    if (abortedGame) {
      continue;
    }

    // Check settle()
    try {
      const deltas = plugin.settle(state);
      const keys = Object.keys(deltas);
      const exactKeys =
        keys.length === players.length &&
        players.every((p) => Object.prototype.hasOwnProperty.call(deltas, p));
      if (!exactKeys) {
        recordFailure(
          'settle-not-zero-sum',
          `settle() keys [${keys.join(', ')}] do not match players [${players.join(', ')}]`,
          seed,
        );
      } else {
        let sum = 0;
        let allInts = true;
        for (const p of players) {
          const val = deltas[p];
          if (typeof val !== 'number' || !Number.isInteger(val)) {
            allInts = false;
            break;
          }
          sum += val;
        }
        if (!allInts) {
          recordFailure('settle-not-zero-sum', `settle() returned non-integer delta`, seed);
        } else if (sum !== 0) {
          recordFailure('settle-not-zero-sum', `settle() deltas sum to ${sum}, expected 0`, seed);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      recordFailure('settle-not-zero-sum', `settle() threw at terminal state: ${msg}`, seed);
    }

    // Check replay equivalence
    try {
      const replayed = replay(plugin, record);
      if (JSON.stringify(replayed) !== JSON.stringify(state)) {
        recordFailure('replay-diverges', `replayed final state differs from live game state`, seed);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      recordFailure('replay-diverges', `replay() threw: ${msg}`, seed);
    }
  }

  return failures;
}

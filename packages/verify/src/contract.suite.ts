import { fileURLToPath } from 'node:url';
import type { GamePlugin } from '@party-games/game-kit';
import { describe, expect, it } from 'vitest';
import { checkPlugin, type ContractOptions } from './contract.js';
import { loadRegressions, saveRegressions } from './regressions.js';

const DEFAULT_GAMES = 200;
const BASE_TIMEOUT_MS = 60_000;

/** Scale the 60s baseline timeout (for 200 games) when running larger fuzz suites. */
export function resolveContractTimeoutMs(opts?: ContractOptions): number {
  let games = opts?.games;
  if (games === undefined) {
    const raw = typeof process !== 'undefined' ? process.env['FUZZ_GAMES'] : undefined;
    const parsed = raw !== undefined ? Number(raw) : NaN;
    games = Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_GAMES;
  }
  return Math.max(BASE_TIMEOUT_MS, Math.ceil((games / DEFAULT_GAMES) * BASE_TIMEOUT_MS));
}

/** Run the plugin contract suite inside a Vitest describe/it block. */
export function runContractSuite<State, Action extends { type: string }, View, Config = unknown>(
  plugin: GamePlugin<State, Action, View, Config>,
  opts?: ContractOptions,
): void {
  describe(`${plugin.id} contract`, () => {
    it(
      'passes the plugin contract',
      () => {
        const file = fileURLToPath(new URL(`../regressions/${plugin.id}.json`, import.meta.url));
        // Under mutation testing failures are deliberate: run fewer games and record nothing.
        const mutating = process.env['STRYKER_MUTATOR_WORKER'] !== undefined;
        const failures = checkPlugin(plugin, {
          ...opts,
          ...(mutating ? { games: 20 } : {}),
          replayGames: loadRegressions(file),
        });
        if (!mutating) saveRegressions(file, failures);
        const summary = failures
          .map((f) => `[${f.code}]${f.seed ? ` (${f.seed})` : ''} ${f.message}`)
          .join('\n');
        expect(failures, summary).toEqual([]);
      },
      resolveContractTimeoutMs(opts),
    ); // fuzzing is CPU-bound; scales above 60s when FUZZ_GAMES > 200
  });
}

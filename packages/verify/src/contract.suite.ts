import type { GamePlugin } from '@party-games/game-kit';
import { describe, expect, it } from 'vitest';
import { checkPlugin, type ContractOptions } from './contract.js';

/** Run the plugin contract suite inside a Vitest describe/it block. */
export function runContractSuite<State, Action extends { type: string }, View, Config = unknown>(
  plugin: GamePlugin<State, Action, View, Config>,
  opts?: ContractOptions,
): void {
  describe(`${plugin.id} contract`, () => {
    it('passes the plugin contract', () => {
      const failures = checkPlugin(plugin, opts);
      const summary = failures
        .map((f) => `[${f.code}]${f.seed ? ` (${f.seed})` : ''} ${f.message}`)
        .join('\n');
      expect(failures, summary).toEqual([]);
    }, 60_000); // fuzzing is CPU-bound; the 5s default flaked on slow CI runners
  });
}

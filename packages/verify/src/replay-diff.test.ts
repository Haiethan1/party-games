import { describe, expect, it } from 'vitest';
import type { GamePlugin } from '@party-games/game-kit';
import { comparePlugins } from './replay-diff.js';

type State = { step: number };
type Action = { type: string };
const plugin: GamePlugin<State, Action, object, undefined> = {
  id: 'fake',
  minPlayers: 2,
  maxPlayers: 2,
  init: () => ({ step: 0 }),
  validate: () => ({ ok: true }),
  apply: (state) => ({ step: state.step + 1 }),
  legalActions: (state, player) => (state.step === 0 && player === 'p1' ? [{ type: 'play' }] : []),
  isTerminal: (state) => state.step >= 1,
  viewFor: (state) => ({ step: state.step }),
  settle: () => ({ p1: 1, p2: -1 }),
  winnerOf: () => 'p1',
  secretsOf: () => [],
};
const paths = (head: typeof plugin) => comparePlugins(plugin, head, 3).map((d) => d.path);

describe('comparePlugins', () => {
  it('finds no differences for identical plugins', () => expect(paths(plugin)).toEqual([]));
  it('reports changed settlement', () =>
    expect(paths({ ...plugin, settle: () => ({ p1: 2, p2: -2 }) })).toContain('settle'));
  it('reports newly legal actions', () =>
    expect(paths({ ...plugin, legalActions: () => [{ type: 'extra' }] })).toContain(
      'legalActions',
    ));
  it('reports newly rejected actions', () =>
    expect(paths({ ...plugin, validate: () => ({ ok: false, reason: 'no' }) })).toContain(
      'validate',
    ));
  it('reports head init exceptions', () =>
    expect(
      paths({
        ...plugin,
        init: () => {
          throw new Error('init');
        },
      }),
    ).toContain('init'));
  it('reports head apply exceptions', () =>
    expect(
      paths({
        ...plugin,
        apply: () => {
          throw new Error('apply');
        },
      }),
    ).toContain('apply'));
  it('reports view additions and later settlement changes', () => {
    const result = paths({
      ...plugin,
      viewFor: (state) => ({ step: state.step, added: true }),
      settle: () => ({ p1: 2, p2: -2 }),
    });
    expect(result).toContain('viewFor.added');
    expect(result).toContain('settle');
  });
  it('reports changed plugin settings', () =>
    expect(paths({ ...plugin, firstTurnExtraMs: 1 })).toContain('firstTurnExtraMs'));
});

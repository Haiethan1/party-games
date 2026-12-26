import { describe, expect, it } from 'vitest';
import type { GamePlugin } from '@party-games/game-kit';
import { comparePlugins, comparePluginMaps, report } from './replay-diff.js';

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
  it('reports action differences and long differing values in visible text', () => {
    const common = Array.from({ length: 40 }, (_, i) => ({ type: `common-${i}` }));
    const a = {
      ...plugin,
      legalActions: () => [...common, { type: 'removed' }],
      viewFor: () => ({ long: `${'x'.repeat(250)}old` }),
    };
    const b = {
      ...a,
      legalActions: () => [...common, { type: 'added' }],
      viewFor: () => ({ long: `${'x'.repeat(250)}new` }),
    };
    const text = report(comparePlugins(a, b, 1), 1);
    expect(text).toContain('removed');
    expect(text).toContain('added');
    expect(text).toContain('old');
    expect(text).toContain('new');
    expect(report([], 1)).toContain('IDENTICAL');
  });
  it('includes actor and action for validation and action exceptions', () => {
    const rejected = comparePlugins(
      plugin,
      { ...plugin, validate: () => ({ ok: false, reason: 'no' }) },
      1,
    );
    const thrown = comparePlugins(
      plugin,
      {
        ...plugin,
        apply: () => {
          throw Error('oops');
        },
      },
      1,
    );
    for (const result of [rejected, thrown]) {
      expect(report(result, 1)).toContain('p1');
      expect(report(result, 1)).toContain('play');
    }
  });
  it('records base exceptions and continues to subsequent games', () => {
    const base = {
      ...plugin,
      init: (seed: string) => {
        if (seed === 'fuzz-0') throw Error('base failure');
        return { step: 0 };
      },
    };
    const result = comparePlugins(base, { ...plugin, settle: () => ({ p1: 2, p2: -2 }) }, 2);
    expect(report(result, 2)).toContain('base failure');
    expect(result.find((d) => d.path === 'settle')?.seed).toBe('fuzz-1');
  });
  it('compares secrets and spectator actions', () => {
    const result = comparePlugins(
      plugin,
      {
        ...plugin,
        secretsOf: (_, p) => (p === 'p2' ? ['generated-secret'] : []),
        legalActions: (s, p) =>
          p === 'spectator' ? [{ type: 'watch' }] : plugin.legalActions(s, p),
      },
      1,
    );
    expect(report(result, 1)).toContain('generated-secret');
    expect(report(result, 1)).toContain('watch');
  });
  it('distinguishes special numbers and undefined keys', () => {
    const a = { ...plugin, viewFor: () => ({ value: NaN, missing: undefined }) };
    const b = { ...plugin, viewFor: () => ({ value: null }) };
    const result = comparePlugins(a, b, 1);
    expect(result.map((d) => d.path)).toContain('viewFor.value');
    expect(result.map((d) => d.path)).toContain('viewFor.missing');
    expect(
      comparePlugins({ ...plugin, viewFor: () => ({ value: Infinity }) }, b, 1).map((d) => d.path),
    ).toContain('viewFor.value');
  });
  it('reports terminal, winner and missing plugins', () => {
    expect(paths({ ...plugin, isTerminal: () => true })).toContain('isTerminal');
    expect(paths({ ...plugin, winnerOf: () => 'p2' })).toContain('winnerOf');
    expect(report(comparePluginMaps(new Map([['fake', plugin]]), new Map(), 1), 1)).toContain(
      'missing',
    );
  });
  it('chooses seeded timeouts even with quiet players', () => {
    const seen: string[] = [];
    const passing = {
      ...plugin,
      legalActions: (s: State, p: string) => (s.step === 0 && p === 'p1' ? [{ type: 'pass' }] : []),
      apply: (s: State, action: Action, _actor: string, ctx: { seed: string }) => {
        if (Number(ctx.seed.slice(5)) % 2 === 1) seen.push(action.type);
        return { step: s.step + 1 };
      },
    };
    comparePlugins(passing, passing, 100);
    expect(seen).toContain('system/timeout');
  });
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

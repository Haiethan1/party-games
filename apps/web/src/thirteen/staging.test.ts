import { describe, expect, it } from 'vitest';
import type { ThirteenView } from '@party-games/thirteen';
import { DEFAULT_THIRTEEN_CONFIG, enumerateLegalPlays, thirteen } from '@party-games/thirteen';
import { advance, clearStaging, stageSelection, type StagingState } from './staging.js';
import { evaluateHints, evaluatePlaySelection } from './logic.js';

function makeView(overrides: Partial<ThirteenView> = {}): ThirteenView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: ['3S', '7S', '7H', '9D', '2H'],
    handCounts: { p1: 5, p2: 5, p3: 5, p4: 5 },
    currentTurn: 'p2',
    trickLeader: 'p2',
    lastPlay: { player: 'p2', cards: ['5S', '5C'], comboKind: 'pair', length: 2 },
    passed: [],
    finishedOrder: [],
    knockedOut: [],
    hasPlayed: { p1: true, p2: true, p3: true, p4: true },
    isFirstPlayOfGame: false,
    instantWins: {},
    rankings: null,
    transfers: [],
    history: [],
    pointDeltas: null,
    over: false,
    ...overrides,
  };
}

describe('thirteen staging', () => {
  it('identifies a four consecutive pair breaker for a passed player', () => {
    const view = makeView({
      currentTurn: 'p1',
      passed: ['p1'],
      lastPlay: { player: 'p2', cards: ['2S'], comboKind: 'single', length: 1 },
      hand: ['3S', '3C', '4S', '4C', '5S', '5C', '6S', '6C', '9D', 'JH', '2H'],
    });
    expect(evaluateHints(view, 'p1')).toEqual({
      disabledIds: ['9D', 'JH', '2H'],
      recommendPass: false,
    });
  });

  it('matches exhaustive selections in seeded first, leading, following and passed positions', () => {
    const seen = new Set<string>();
    for (let game = 0; game < 12; game++) {
      const seed = `hints-${game}`;
      let state = thirteen.init(seed, undefined, ['p1', 'p2', 'p3', 'p4']);
      for (let step = 0; step < 160 && !thirteen.isTerminal(state); step++) {
        const actor = state.currentTurn!;
        const actions = thirteen.legalActions(state, actor);
        const variants =
          state.lastPlay && !seen.has('passed')
            ? [state, { ...state, passedAtPlayCount: { ...state.passedAtPlayCount, [actor]: 0 } }]
            : [state];
        for (const position of variants) {
          const view = thirteen.viewFor(position, actor);
          const kind = view.isFirstPlayOfGame
            ? 'first'
            : !view.lastPlay
              ? 'leading'
              : view.passed.includes(actor)
                ? 'passed'
                : 'following';
          const positionActions = thirteen.legalActions(position, actor);
          if (!seen.has(kind) || (step % 17 === 0 && view.hand.length <= 9)) {
            seen.add(kind);
            const playable = new Set<string>();
            for (let mask = 1; mask < 2 ** view.hand.length; mask++) {
              const ids = view.hand.filter((_, i) => (mask & (1 << i)) !== 0);
              if (evaluatePlaySelection(view, actor, ids).canPlay)
                ids.forEach((id) => playable.add(id));
            }
            const hints = evaluateHints(view, actor);
            for (const id of view.hand)
              expect(hints.disabledIds.includes(id)).toBe(!playable.has(id));
            expect(hints.recommendPass).toBe(
              positionActions.length === 1 && positionActions[0]?.type === 'pass',
            );
          }
        }
        const index = (game * 31 + step * 17) % actions.length;
        state = thirteen.apply(state, actions[index]!, actor, { seed, step, at: step });
      }
    }
    expect([...seen].sort()).toEqual(['first', 'following', 'leading', 'passed']);
  });

  it('finds opening runs beyond the enumeration cap', () => {
    const view = makeView({
      currentTurn: 'p1',
      lastPlay: null,
      isFirstPlayOfGame: true,
      hand: ['3S', '4S', '4C', '4D', '5S', '5C', '5D', '6S', '6C', '7S', '7C', '8S', '8C'],
    });
    const hints = evaluateHints(view, 'p1');
    expect(hints.disabledIds).not.toContain('8S');
    expect(hints.disabledIds).not.toContain('8C');
  });
  it('cancels gaps, lost cards and trick resets, and submits legal cards', () => {
    const staged = stageSelection(['7S', '7H', 'XX'], ['7S', '7H'], 4, true);
    expect(advance(staged, makeView(), 'p1', 6)).toEqual({
      type: 'cancel',
      reason: 'missed a table update',
    });
    expect(advance(staged, makeView({ hand: ['7S'] }), 'p1', 5)).toEqual({
      type: 'cancel',
      reason: 'staged cards are no longer in your hand',
    });
    expect(advance(staged, makeView({ lastPlay: null }), 'p1', 5)).toEqual({
      type: 'cancel',
      reason: 'the trick reset',
    });
    expect(advance(staged, makeView({ currentTurn: 'p1' }), 'p1', 5)).toEqual({
      type: 'submit',
      action: { type: 'play', cards: ['7S', '7H'] },
    });
    expect(clearStaging().cardIds).toEqual([]);
  });

  it('only auto-submits plays accepted by the server in seeded games', () => {
    let random = 12345;
    const pick = (n: number) => {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      return random % n;
    };
    let submits = 0,
      illegal = 0,
      resets = 0;
    const players = ['p1', 'p2', 'p3', 'p4'];
    for (let game = 0; game < 100; game++) {
      const seed = `staging-${game}`;
      let state = thirteen.init(seed, undefined, players);
      let staged: StagingState = clearStaging();
      let owner = '';
      for (let version = 0; version < 600 && !thirteen.isTerminal(state); version++) {
        const ctx = { seed, step: version, at: version };
        if (staged.cardIds.length) {
          const result = advance(staged, thirteen.viewFor(state, owner), owner, version);
          if (result.type === 'keep') staged = result.state;
          else {
            if (result.type === 'submit') {
              expect(thirteen.validate(state, result.action, owner, ctx)).toEqual({ ok: true });
              submits++;
            } else if (result.reason === 'the trick reset') resets++;
            else if (
              state.currentTurn === owner &&
              ![
                'missed a table update',
                'staged cards are no longer in your hand',
                'you finished',
                'you were knocked out',
                'the game is over',
              ].includes(result.reason)
            ) {
              expect(
                thirteen.validate(state, { type: 'play', cards: [...staged.cardIds] }, owner, ctx)
                  .ok,
              ).toBe(false);
              illegal++;
            }
            staged = clearStaging();
          }
        }
        if (!staged.cardIds.length) {
          const candidates = players.filter(
            (p) =>
              p !== state.currentTurn &&
              !state.finishedOrder.includes(p) &&
              !state.knockedOut.includes(p),
          );
          if (candidates.length) {
            owner = candidates[pick(candidates.length)]!;
            const view = thirteen.viewFor(state, owner);
            const combos = enumerateLegalPlays(view.hand, null, DEFAULT_THIRTEEN_CONFIG);
            const cards =
              pick(3) === 0
                ? view.hand.slice(0, 2)
                : (combos[pick(combos.length)]?.cards.map((c) => c.id) ?? []);
            staged = stageSelection(cards, view.hand, version, view.lastPlay !== null);
          }
        }
        const actor = state.currentTurn!;
        const actions = thirteen.legalActions(state, actor);
        state = thirteen.apply(state, actions[pick(actions.length)]!, actor, ctx);
      }
    }
    expect(submits).toBeGreaterThan(0);
    expect(illegal).toBeGreaterThan(0);
    expect(resets).toBeGreaterThan(0);
  });
});

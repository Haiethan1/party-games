import { describe, expect, it } from 'vitest';
import type { ThirteenView } from '@party-games/thirteen';
import { DEFAULT_THIRTEEN_CONFIG, enumerateLegalPlays, thirteen } from '@party-games/thirteen';
import { advance, clearStaging, stageSelection, type StagingState } from './staging.js';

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

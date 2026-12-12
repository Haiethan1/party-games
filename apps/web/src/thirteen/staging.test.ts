import { describe, expect, it } from 'vitest';
import type { ThirteenView } from '@party-games/thirteen';
import {
  EMPTY_STAGING_STATE,
  clearStaging,
  evaluateStaging,
  recheckStaging,
  reconcileStaging,
  stageSelection,
} from './staging.js';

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
    instantWinner: null,
    instantWinReason: null,
    rankings: null,
    transfers: [],
    pointDeltas: null,
    over: false,
    ...overrides,
  };
}

describe('thirteen staging', () => {
  it('stages cards in hand, marks stale when board version advances, and re-checks', () => {
    const staged = stageSelection(['7S', '7H', 'XX'], ['3S', '7S', '7H', '2H'], 4);
    expect(staged).toEqual({ cardIds: ['7S', '7H'], stagedAtVersion: 4 });

    const waitingView = makeView({ currentTurn: 'p2' });
    expect(evaluateStaging(staged, waitingView, 'p1', 4)).toEqual({
      stale: false,
      canSubmit: false,
      action: null,
      statusMessage: 'Waiting for your turn — ready to submit when your turn arrives',
    });

    // Version advances from 4 to 5 -> stale
    const myTurnView = makeView({ currentTurn: 'p1' });
    expect(evaluateStaging(staged, myTurnView, 'p1', 5)).toEqual({
      stale: true,
      canSubmit: false,
      action: null,
      statusMessage: undefined,
    });

    // Re-check updates stagedAtVersion to 5 and becomes submittable
    const rechecked = recheckStaging(staged, myTurnView.hand, 5);
    expect(rechecked).toEqual({ cardIds: ['7S', '7H'], stagedAtVersion: 5 });
    expect(evaluateStaging(rechecked, myTurnView, 'p1', 5)).toEqual({
      stale: false,
      canSubmit: true,
      action: { type: 'play', cards: ['7S', '7H'] },
      statusMessage: 'Ready to play staged combo',
    });
  });

  it('reconciles cards leaving hand and clears cleanly', () => {
    const staged = stageSelection(['7S', '7H'], ['7S', '7H', '2H'], 2);
    expect(reconcileStaging(staged, ['7S', '2H'])).toEqual({
      cardIds: ['7S'],
      stagedAtVersion: 2,
    });
    expect(reconcileStaging(staged, ['2H'])).toEqual(EMPTY_STAGING_STATE);
    expect(clearStaging()).toEqual(EMPTY_STAGING_STATE);
  });
});

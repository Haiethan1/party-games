import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THIRTEEN_CONFIG,
  beats,
  classifyCombo,
  parseCardId,
  type ThirteenView,
} from '@party-games/thirteen';
import { makeCard } from '@party-games/ui-kit';
import {
  playDisabledText,
  evaluatePass,
  evaluatePlaySelection,
  formatComboName,
  formatInstantWinReason,
  getOpponentSeats,
  getPlayerRank,
  mapOpponentsToTablePositions,
  reconcileHandOrder,
} from './logic.js';

function makeBaseView(overrides: Partial<ThirteenView> = {}): ThirteenView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: ['3S', '3C', '4D', '5D', '6D', '7H', '8H', '9H', '10S', 'JS', 'QS', 'KS', '2H'],
    handCounts: { p1: 13, p2: 13, p3: 13, p4: 13 },
    currentTurn: 'p1',
    trickLeader: 'p1',
    lastPlay: null,
    passed: [],
    finishedOrder: [],
    knockedOut: [],
    hasPlayed: { p1: false, p2: false, p3: false, p4: false },
    isFirstPlayOfGame: false,
    instantWins: {},
    rankings: null,
    transfers: [],
    history: [],
    earlierPlays: [],
    pointDeltas: null,
    over: false,
    ...overrides,
    pile:
      overrides.pile ??
      (overrides.lastPlay === undefined ? [] : overrides.lastPlay ? [overrides.lastPlay] : []),
  };
}

describe('thirteen logic', () => {
  it('orders opponents clockwise starting after selfId', () => {
    expect(getOpponentSeats(['p1', 'p2', 'p3', 'p4'], 'p1')).toEqual(['p2', 'p3', 'p4']);
    expect(getOpponentSeats(['p1', 'p2', 'p3', 'p4'], 'p3')).toEqual(['p4', 'p1', 'p2']);
  });

  it('maps 3 opponents to deterministic top-down table positions and rejects non-4p counts', () => {
    expect(mapOpponentsToTablePositions([])).toBeNull();
    expect(mapOpponentsToTablePositions(['p2'])).toBeNull();
    expect(mapOpponentsToTablePositions(['p2', 'p3'])).toBeNull();
    expect(mapOpponentsToTablePositions(['p2', 'p3', 'p4', 'p5'])).toBeNull();
    expect(mapOpponentsToTablePositions(['p2', 'p3', 'p4'])).toEqual([
      { playerId: 'p2', position: 'left' },
      { playerId: 'p3', position: 'top' },
      { playerId: 'p4', position: 'right' },
    ]);

    const clockwiseFromP3 = getOpponentSeats(['p1', 'p2', 'p3', 'p4'], 'p3');
    expect(mapOpponentsToTablePositions(clockwiseFromP3)).toEqual([
      { playerId: 'p4', position: 'left' },
      { playerId: 'p1', position: 'top' },
      { playerId: 'p2', position: 'right' },
    ]);
  });

  it('preserves user hand ordering when reconciling server hand updates', () => {
    const manual = [makeCard('2', 'hearts'), makeCard('4', 'diamonds'), makeCard('3', 'spades')];
    expect(reconcileHandOrder(manual, ['3S', '2H']).map((c) => c.id)).toEqual(['2H', '3S']);
    expect(reconcileHandOrder([], ['2H', '3S', '3C']).map((c) => c.id)).toEqual(['3S', '3C', '2H']);
  });

  it('enforces first play 3S requirement and valid combo classification', () => {
    const firstView = makeBaseView({ isFirstPlayOfGame: true });

    const missing3S = evaluatePlaySelection(firstView, 'p1', ['3C']);
    expect(missing3S.canPlay).toBe(false);
    expect(missing3S.disabledReason).toBe('First play must include 3 of spades');

    const pairWith3S = evaluatePlaySelection(firstView, 'p1', ['3C', '3S']);
    expect(pairWith3S.canPlay).toBe(true);
    expect(pairWith3S.action).toEqual({ type: 'play', cards: ['3S', '3C'] });
    expect(pairWith3S.combo?.kind).toBe('pair');

    const invalidCombo = evaluatePlaySelection(firstView, 'p1', ['3S', '4D']);
    expect(invalidCombo.canPlay).toBe(false);
    expect(invalidCombo.disabledReason).toBe(
      'Not a valid combo: try matching ranks, a run of 3+ (no 2s), or pairs in a row',
    );
  });

  it('rejects plays that do not beat lastPlay, on other turns, or when passed without 4-pairs', () => {
    const notMyTurn = evaluatePlaySelection(makeBaseView({ currentTurn: 'p2' }), 'p1', ['3S']);
    expect(notMyTurn.canPlay).toBe(false);
    expect(notMyTurn.disabledReason).toBe('Wait for your turn');

    const beatingView = makeBaseView({
      lastPlay: { player: 'p2', cards: ['9S'], comboKind: 'single', length: 1 },
    });
    expect(evaluatePlaySelection(beatingView, 'p1', ['4D'])).toMatchObject({
      canPlay: false,
      disabledReason: 'Does not beat current play: needs a higher single',
    });
    expect(evaluatePlaySelection(beatingView, 'p1', ['2H'])).toMatchObject({
      canPlay: true,
      action: { type: 'play', cards: ['2H'] },
    });

    const passedView = makeBaseView({
      hand: ['6S', '6C', '7S', '7C', '8S', '8C', '9S', '9C', '2H'],
      passed: ['p1'],
      lastPlay: { player: 'p2', cards: ['2S'], comboKind: 'single', length: 1 },
    });
    expect(evaluatePlaySelection(passedView, 'p1', ['2H'])).toMatchObject({
      canPlay: false,
      disabledReason: 'Passed players can only play 4 consecutive pairs',
    });
    expect(
      evaluatePlaySelection(passedView, 'p1', ['6S', '6C', '7S', '7C', '8S', '8C', '9S', '9C']),
    ).toMatchObject({
      canPlay: true,
    });
  });

  it('evaluates pass eligibility and rank/label helpers', () => {
    expect(evaluatePass(makeBaseView({ lastPlay: null }), 'p1')).toEqual({
      canPass: false,
      disabledReason: 'Trick leader cannot pass',
    });
    expect(
      evaluatePass(
        makeBaseView({ lastPlay: { player: 'p2', cards: ['4S'], comboKind: 'single', length: 1 } }),
        'p1',
      ),
    ).toEqual({
      canPass: true,
      disabledReason: null,
    });

    const rankedView = makeBaseView({
      finishedOrder: ['p2'],
      rankings: ['p2', 'p1', 'p3', 'p4'],
      over: true,
    });
    expect(getPlayerRank(rankedView, 'p2')).toBe(1);
    expect(getPlayerRank(rankedView, 'p4')).toBe(4);
    expect(formatComboName('pair_run_3', 6)).toBe('3-pair run (breaker)');
    expect(formatInstantWinReason('six_pairs')).toBe('6 pairs');
    expect(formatInstantWinReason('thirteen_straight')).toBe('13-card straight (3 through 2)');
  });
});

describe('beginner play guidance', () => {
  const text = (view: ThirteenView, enabled = true, pass = false, selected: string[] = []) =>
    playDisabledText(
      view,
      'p1',
      selected,
      enabled,
      pass,
      evaluatePlaySelection(view, 'p1', selected),
    );
  const pile = (cards: string[], kind: 'single' | 'pair' | 'triple') =>
    makeBaseView({ lastPlay: { player: 'p2', cards, comboKind: kind, length: cards.length } });
  it('teaches the opening only when enabled and on turn', () => {
    const view = makeBaseView({ isFirstPlayOfGame: true });
    expect(text(view)).toBe('You open: play 3♠, alone or in a combo with it');
    expect(text(view, false)).toBe('Select cards to play');
    expect(text({ ...view, currentTurn: 'p2' })).toBe('Wait for your turn');
  });
  it('explains the pile kind for a non-beating pair', () => {
    const view = pile(['9S', '9C'], 'pair');
    expect(evaluatePlaySelection(view, 'p1', ['3S', '3C']).disabledReason).toBe(
      'Does not beat current play: needs a higher pair',
    );
  });
  it('shows valid chops, including when passing is recommended', () => {
    const single = pile(['2S'], 'single');
    const pair = pile(['2S', '2C'], 'pair');
    expect(text(single)).toContain('44 55 66');
    expect(text(single)).toContain('four of a kind');
    expect(text(pair)).toContain('four of a kind');
    expect(text(pair)).not.toContain('3 pairs');
    expect(text({ ...single, passed: ['p1'] })).toContain('44 55 66 77');
    expect(text(pile(['2S', '2C', '2D'], 'triple'))).toBe('Select cards to play');
    expect(text(single, false)).toBe('Select cards to play');
    expect(text(single, true, true)).toContain('44 55 66');
    expect(text(pile(['9S'], 'single'), true, true)).toBe('Nothing in your hand can play, so pass');
    const combo = (ids: string[]) =>
      classifyCombo(
        ids.map((id) => parseCardId(id)!),
        DEFAULT_THIRTEEN_CONFIG.suitOrder,
      )!;
    const run3 = combo(['4S', '4C', '5S', '5C', '6S', '6C']);
    const quad = combo(['4S', '4C', '4D', '4H']);
    const run4 = combo(['4S', '4C', '5S', '5C', '6S', '6C', '7S', '7C']);
    expect(beats(run3, combo(['2S']), DEFAULT_THIRTEEN_CONFIG)).toBe(true);
    for (const breaker of [quad, run4])
      for (const twos of [['2S'], ['2S', '2C']])
        expect(beats(breaker, combo(twos), DEFAULT_THIRTEEN_CONFIG)).toBe(true);
    expect(beats(run3, combo(['2S', '2C']), DEFAULT_THIRTEEN_CONFIG)).toBe(false);
  });
});

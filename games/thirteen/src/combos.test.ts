import { describe, expect, it } from 'vitest';
import { parseCardId, type Card, type CardId } from './cards.js';
import {
  beats,
  classifyCombo,
  detectInstantWin,
  enumerateLegalPlays,
  type Combo,
} from './combos.js';
import { DEFAULT_THIRTEEN_CONFIG, resolveConfig } from './config.js';

function cards(ids: readonly CardId[]): Card[] {
  return ids.map((id) => {
    const parsed = parseCardId(id);
    if (!parsed) {
      throw new Error(`Bad test card id: ${id}`);
    }
    return parsed;
  });
}

function combo(ids: readonly CardId[], config = DEFAULT_THIRTEEN_CONFIG): Combo {
  const c = classifyCombo(cards(ids), config.suitOrder);
  if (!c) {
    throw new Error(`Expected valid combo for [${ids.join(', ')}]`);
  }
  return c;
}

describe('classifyCombo', () => {
  const suits = DEFAULT_THIRTEEN_CONFIG.suitOrder;

  it.each([
    { ids: ['3S'], kind: 'single', top: '3S' },
    { ids: ['2H'], kind: 'single', top: '2H' },
    { ids: ['7S', '7H'], kind: 'pair', top: '7H' },
    { ids: ['JD', 'JC', 'JS'], kind: 'triple', top: 'JD' },
    { ids: ['9S', '9C', '9D', '9H'], kind: 'quad', top: '9H' },
    { ids: ['3H', '4C', '5S'], kind: 'run', top: '5S' },
    { ids: ['QD', 'KS', 'AH'], kind: 'run', top: 'AH' },
    {
      ids: ['3S', '4C', '5D', '6H', '7S', '8C', '9D', '10H', 'JS', 'QC', 'KD', 'AH'],
      kind: 'run',
      top: 'AH',
    },
    { ids: ['3S', '3C', '4D', '4H', '5S', '5D'], kind: 'pair_run_3', top: '5D' },
    { ids: ['JS', 'JH', 'QS', 'QC', 'KS', 'KD', 'AS', 'AC'], kind: 'pair_run_4', top: 'AC' },
  ])('classifies valid combo $ids as $kind (top=$top)', ({ ids, kind, top }) => {
    const result = classifyCombo(cards(ids), suits);
    expect(result).not.toBeNull();
    expect(result?.kind).toBe(kind);
    expect(result?.length).toBe(ids.length);
    expect(result?.topCard.id).toBe(top);
  });

  it.each([
    { label: 'empty', ids: [] },
    { label: 'duplicate card', ids: ['3S', '3S'] },
    { label: 'mismatched pair', ids: ['3S', '4S'] },
    { label: '2-card run', ids: ['3S', '4C'] },
    { label: 'run with 2 at top (K-A-2)', ids: ['KS', 'AC', '2D'] },
    { label: 'run with 2 at bottom (2-3-4)', ids: ['2S', '3C', '4D'] },
    { label: 'wraparound run (A-2-3)', ids: ['AS', '2C', '3D'] },
    { label: 'gapped run', ids: ['3S', '4C', '6D'] },
    { label: '2-pair run (too short)', ids: ['3S', '3C', '4D', '4H'] },
    {
      label: '5-pair run (not allowed)',
      ids: ['3S', '3C', '4D', '4H', '5S', '5C', '6D', '6H', '7S', '7C'],
    },
    { label: '3-pair run containing 2s', ids: ['KS', 'KC', 'AS', 'AC', '2S', '2C'] },
    { label: '4-pair run containing 2s', ids: ['QS', 'QC', 'KS', 'KC', 'AS', 'AC', '2S', '2C'] },
    { label: 'gapped pair-run', ids: ['3S', '3C', '5D', '5H', '6S', '6C'] },
    { label: 'quad plus pair', ids: ['3S', '3C', '3D', '3H', '4S', '4C'] },
  ])('rejects invalid combo: $label ($ids)', ({ ids }) => {
    expect(classifyCombo(cards(ids), suits)).toBeNull();
  });
});

describe('beats comparison table', () => {
  it.each([
    // Singles: rank then suit
    { next: ['4S'], prev: ['3H'], expected: true },
    { next: ['3C'], prev: ['3S'], expected: true },
    { next: ['3H'], prev: ['3D'], expected: true },
    { next: ['3S'], prev: ['3C'], expected: false },
    { next: ['2S'], prev: ['AH'], expected: true },
    // Pairs: rank then top suit
    { next: ['5S', '5D'], prev: ['5C', '5S'], expected: true },
    { next: ['5C', '5H'], prev: ['5S', '5D'], expected: true },
    { next: ['6S', '6C'], prev: ['5D', '5H'], expected: true },
    // Triples & quads
    { next: ['4S', '4C', '4D'], prev: ['3C', '3D', '3H'], expected: true },
    { next: ['4S', '4C', '4D', '4H'], prev: ['3S', '3C', '3D', '3H'], expected: true },
    // Runs: same length only, top card (rank then suit of highest card) breaks ties
    { next: ['3S', '4S', '5C'], prev: ['3H', '4H', '5S'], expected: true },
    { next: ['3H', '4H', '5S'], prev: ['3S', '4S', '5C'], expected: false },
    { next: ['QS', 'KS', 'AC'], prev: ['JS', 'QD', 'KH'], expected: true },
    { next: ['3S', '4S', '5S', '6S'], prev: ['3H', '4H', '5H'], expected: false },
    // Pair-runs: same length compare top card
    {
      next: ['4S', '4C', '5D', '5H', '6S', '6C'],
      prev: ['3D', '3H', '4D', '4H', '5D', '5H'],
      expected: true,
    },
    {
      next: ['3S', '3C', '4S', '4C', '5S', '5H'],
      prev: ['3D', '3H', '4D', '4H', '5C', '5D'],
      expected: true,
    },
    {
      next: ['3S', '3C', '4S', '4C', '5S', '5D'],
      prev: ['3D', '3H', '4D', '4H', '5C', '5H'],
      expected: false,
    },
    // Pair-run 4 vs pair-run 4
    {
      next: ['3S', '3C', '4S', '4C', '5S', '5C', '6S', '6H'],
      prev: ['3D', '3H', '4D', '4H', '5D', '5H', '6C', '6D'],
      expected: true,
    },
  ])('same-type comparison: $next vs $prev => $expected', ({ next, prev, expected }) => {
    expect(beats(combo(next), combo(prev), DEFAULT_THIRTEEN_CONFIG)).toBe(expected);
  });

  it('respects custom suitOrder in config', () => {
    const reversedSuits = resolveConfig({
      suitOrder: ['hearts', 'diamonds', 'clubs', 'spades'],
    });
    expect(beats(combo(['3S'], reversedSuits), combo(['3H'], reversedSuits), reversedSuits)).toBe(
      true,
    );
    expect(beats(combo(['3H'], reversedSuits), combo(['3S'], reversedSuits), reversedSuits)).toBe(
      false,
    );
  });
});

describe('breaker matrix', () => {
  const pairRun3 = combo(['3S', '3C', '4S', '4C', '5S', '5C']);
  const quad = combo(['6S', '6C', '6D', '6H']);
  const quadOfTwos = combo(['2S', '2C', '2D', '2H']);
  const pairRun4 = combo(['7S', '7C', '8S', '8C', '9S', '9C', '10S', '10C']);

  const single2 = combo(['2H']);
  const pair2 = combo(['2D', '2H']);
  const triple2 = combo(['2S', '2D', '2H']);
  const singleA = combo(['AH']);
  const pairA = combo(['AD', 'AH']);
  const tripleA = combo(['AS', 'AD', 'AH']);
  const run3 = combo(['QS', 'KC', 'AD']);

  it.each([
    // pair_run_3 vs 2-combos & normal combos
    { breaker: pairRun3, target: single2, expected: true },
    { breaker: pairRun3, target: pair2, expected: false },
    { breaker: pairRun3, target: triple2, expected: false },
    { breaker: pairRun3, target: singleA, expected: false },
    { breaker: pairRun3, target: pairA, expected: false },
    { breaker: pairRun3, target: run3, expected: false },
    // quad vs 2-combos & normal combos
    { breaker: quad, target: single2, expected: true },
    { breaker: quad, target: pair2, expected: true },
    { breaker: quad, target: triple2, expected: false },
    { breaker: quad, target: singleA, expected: false },
    { breaker: quad, target: pairA, expected: false },
    { breaker: quad, target: tripleA, expected: false },
    // pair_run_4 vs 2-combos & normal combos
    { breaker: pairRun4, target: single2, expected: true },
    { breaker: pairRun4, target: pair2, expected: true },
    { breaker: pairRun4, target: triple2, expected: false },
    { breaker: pairRun4, target: singleA, expected: false },
    { breaker: pairRun4, target: pairA, expected: false },
    { breaker: pairRun4, target: tripleA, expected: false },
    // breaker ladder: pair_run_3 < quad < pair_run_4
    { breaker: quad, target: pairRun3, expected: true },
    { breaker: pairRun4, target: pairRun3, expected: true },
    { breaker: pairRun4, target: quad, expected: true },
    { breaker: pairRun4, target: quadOfTwos, expected: true },
    { breaker: pairRun3, target: quad, expected: false },
    { breaker: pairRun3, target: pairRun4, expected: false },
    { breaker: quad, target: pairRun4, expected: false },
  ])(
    'breaker matrix: $breaker.kind vs $target.kind => $expected',
    ({ breaker, target, expected }) => {
      expect(beats(breaker, target, DEFAULT_THIRTEEN_CONFIG)).toBe(expected);
    },
  );

  it('honors custom breakerRules config table', () => {
    const custom = resolveConfig({
      breakerRules: {
        ladder: ['quad', 'pair_run_3', 'pair_run_4'],
        beatsTwoCombos: {
          pair_run_3: ['single_2', 'pair_2'],
          quad: ['single_2'],
          pair_run_4: ['single_2', 'pair_2', 'triple_2'],
        },
      },
    });
    expect(beats(pairRun3, pair2, custom)).toBe(true);
    expect(beats(quad, pair2, custom)).toBe(false);
    expect(beats(pairRun3, quad, custom)).toBe(true);
    expect(beats(quad, pairRun3, custom)).toBe(false);
  });
});

describe('detectInstantWin', () => {
  it('detects 13-card straight', () => {
    const hand: CardId[] = [
      '3S',
      '4C',
      '5D',
      '6H',
      '7S',
      '8C',
      '9D',
      '10H',
      'JS',
      'QC',
      'KD',
      'AH',
      '2S',
    ];
    expect(detectInstantWin(hand)).toBe('thirteen_straight');
    const fourTwos = '2S 2C 2D 2H 3S 4C 5D 7H 8S 9C JD KH AS'.split(' ');
    expect(detectInstantWin(fourTwos)).toBe('four_twos');
    const fivePairRun = '3S 3C 4S 4C 5S 5C 6S 6C 7S 7C 9D JH KS'.split(' ');
    expect(detectInstantWin(fivePairRun)).toBe('five_pair_run');
    // Five pairs with a gap, and A-2 at the top, are not a run of five.
    const gap = '3S 3C 4S 4C 5S 5C 6S 6C 8S 8C 9D JH KS'.split(' ');
    expect(detectInstantWin(gap)).toBeNull();
    const throughTwo = '10S 10C JS JC QS QC KS KC 2S 2C 3D 5H 7S'.split(' ');
    expect(detectInstantWin(throughTwo)).toBeNull();
  });

  it('detects 6 distinct pairs', () => {
    const hand: CardId[] = [
      '3S',
      '3C',
      '5D',
      '5H',
      '7S',
      '7C',
      '9D',
      '9H',
      'JS',
      'JC',
      'AD',
      'AH',
      '2S',
    ];
    expect(detectInstantWin(hand)).toBe('six_pairs');
  });

  it('counts a quad as two rank-pairs toward 6 pairs', () => {
    const hand: CardId[] = [
      '3S',
      '3C',
      '3D',
      '3H',
      '5S',
      '5C',
      '7D',
      '7H',
      '9S',
      '9C',
      'JD',
      'JH',
      'AS',
    ];
    expect(detectInstantWin(hand)).toBe('six_pairs');
  });

  it('returns null for normal hands with fewer than 6 pairs', () => {
    const hand: CardId[] = [
      '3S',
      '3C',
      '5D',
      '5H',
      '7S',
      '7C',
      '9D',
      '9H',
      'JS',
      'JC',
      'QD',
      'KH',
      '2S',
    ];
    expect(detectInstantWin(hand)).toBeNull();
  });
});

describe('enumerateLegalPlays', () => {
  it('requires every requested card along with the existing required card', () => {
    const hand: CardId[] = ['3S', '4S', '5S', '6S'];
    const plays = enumerateLegalPlays(hand, null, DEFAULT_THIRTEEN_CONFIG, {
      mustIncludeCard: '3S',
      mustIncludeCards: ['5S', '6S'],
      limit: 1,
    });
    expect(plays).toHaveLength(1);
    expect(plays[0]!.cards.map((card) => card.id)).toEqual(['3S', '4S', '5S', '6S']);
    expect(
      enumerateLegalPlays(hand, null, DEFAULT_THIRTEEN_CONFIG, { mustIncludeCards: ['2H'] }),
    ).toEqual([]);
  });
  it('enumerates runs and respects MAX_LEGAL_ACTIONS cap without dropping singles/breakers', () => {
    const denseHand: CardId[] = [
      '3S',
      '3C',
      '3D',
      '4S',
      '4C',
      '4D',
      '5S',
      '5C',
      '5D',
      '6S',
      '6C',
      '6D',
      '7S',
    ];
    const plays = enumerateLegalPlays(denseHand, null, DEFAULT_THIRTEEN_CONFIG);
    expect(plays.length).toBeLessThanOrEqual(64);
    expect(plays.some((p) => p.kind === 'single')).toBe(true);
    expect(plays.some((p) => p.kind === 'pair')).toBe(true);
    expect(plays.some((p) => p.kind === 'triple')).toBe(true);
    expect(plays.some((p) => p.kind === 'run')).toBe(true);
    expect(plays.some((p) => p.kind === 'pair_run_3' || p.kind === 'pair_run_4')).toBe(true);
  });
});

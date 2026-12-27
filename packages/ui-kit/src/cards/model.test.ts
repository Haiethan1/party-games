import { describe, expect, it } from 'vitest';
import {
  compareStandardByRank,
  compareThirteenByRank,
  compareThirteenBySuit,
  createDeck,
  formatCardLabel,
  isRedSuit,
  isStagingStale,
  makeCard,
  moveCard,
  moveCardGroup,
  reorderCards,
  sortHand,
} from './model.js';

describe('cards/model', () => {
  it('creates a standard 52-card deck with unique IDs across 4 suits and 13 ranks', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(52);
    const ids = new Set(deck.map((c) => c.id));
    expect(ids.size).toBe(52);
    expect(deck.filter((c) => c.suit === 'spades')).toHaveLength(13);
    expect(deck.filter((c) => c.suit === 'hearts')).toHaveLength(13);
  });

  it('distinguishes red and black suits and formats accessible labels', () => {
    expect(isRedSuit('hearts')).toBe(true);
    expect(isRedSuit('diamonds')).toBe(true);
    expect(isRedSuit('spades')).toBe(false);
    expect(isRedSuit('clubs')).toBe(false);

    expect(formatCardLabel(makeCard('A', 'spades'))).toBe('Ace of spades');
    expect(formatCardLabel(makeCard('10', 'hearts'))).toBe('10 of hearts');
    expect(formatCardLabel(makeCard('K', 'diamonds'))).toBe('King of diamonds');
  });

  it('sorts 13-style rank order with 3 lowest, A below 2, and 2 highest (and suit tie-breaker)', () => {
    const hand = [
      makeCard('A', 'spades'),
      makeCard('2', 'spades'),
      makeCard('3', 'hearts'),
      makeCard('2', 'hearts'),
      makeCard('K', 'clubs'),
      makeCard('3', 'spades'),
    ];
    const sorted = sortHand(hand, compareThirteenByRank);
    expect(sorted.map((c) => c.id)).toEqual(['3S', '3H', 'KC', 'AS', '2S', '2H']);
    // Does not mutate input array
    expect(hand.map((c) => c.id)).toEqual(['AS', '2S', '3H', '2H', 'KC', '3S']);
  });

  it('sorts by 13-style suit order and standard rank order', () => {
    const hand = [
      makeCard('2', 'hearts'),
      makeCard('A', 'spades'),
      makeCard('3', 'diamonds'),
      makeCard('4', 'clubs'),
      makeCard('3', 'spades'),
    ];
    expect(sortHand(hand, compareThirteenBySuit).map((c) => c.id)).toEqual([
      '3S',
      'AS',
      '4C',
      '3D',
      '2H',
    ]);
    expect(sortHand(hand, compareStandardByRank).map((c) => c.id)).toEqual([
      'AS',
      '2H',
      '3D',
      '3S',
      '4C',
    ]);
  });

  it('reorders cards cleanly without mutating and handles out-of-bounds safely', () => {
    const cards = [makeCard('3', 'spades'), makeCard('4', 'clubs'), makeCard('5', 'hearts')];

    expect(reorderCards(cards, 0, 2).map((c) => c.id)).toEqual(['4C', '5H', '3S']);
    expect(reorderCards(cards, 2, 0).map((c) => c.id)).toEqual(['5H', '3S', '4C']);
    expect(reorderCards(cards, -1, 1).map((c) => c.id)).toEqual(['3S', '4C', '5H']);
    expect(reorderCards(cards, 1, 99).map((c) => c.id)).toEqual(['3S', '4C', '5H']);

    expect(moveCard(cards, 1, -1).map((c) => c.id)).toEqual(['4C', '3S', '5H']);
    expect(moveCard(cards, 0, -1).map((c) => c.id)).toEqual(['3S', '4C', '5H']);
    expect(moveCard(cards, 2, 1).map((c) => c.id)).toEqual(['3S', '4C', '5H']);
  });

  it('moves selected cards as an ordered block without mutating the hand', () => {
    const cards = [
      makeCard('3', 'spades'),
      makeCard('4', 'clubs'),
      makeCard('5', 'hearts'),
      makeCard('6', 'hearts'),
    ];
    expect(moveCardGroup(cards, ['4C', '6H'], 0).map((c) => c.id)).toEqual([
      '4C',
      '6H',
      '3S',
      '5H',
    ]);
    expect(moveCardGroup(cards, ['4C', '6H'], 99).map((c) => c.id)).toEqual([
      '3S',
      '5H',
      '4C',
      '6H',
    ]);
    expect(cards.map((c) => c.id)).toEqual(['3S', '4C', '5H', '6H']);
    expect(moveCardGroup(cards, [], 0)).toEqual(cards);
  });

  it('detects stale staging only when cards exist and stateVersion advanced past stagedAtVersion', () => {
    expect(isStagingStale(5, 5, 2)).toBe(false);
    expect(isStagingStale(6, 5, 2)).toBe(true);
    expect(isStagingStale(6, 5, 0)).toBe(false);
    expect(isStagingStale(6, null, 2)).toBe(false);
    expect(isStagingStale(4, 5, 2)).toBe(false);
  });
});

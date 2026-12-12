import { describe, expect, it } from 'vitest';
import type { ThirteenView } from '@party-games/thirteen';
import { detectBreakerToast, detectKnockoutToast } from './events.js';

function makeView(overrides: Partial<ThirteenView> = {}): ThirteenView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: ['3S'],
    handCounts: { p1: 1, p2: 1, p3: 1, p4: 1 },
    currentTurn: 'p1',
    trickLeader: 'p1',
    lastPlay: null,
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

const NAMES = new Map([
  ['p1', 'Alice'],
  ['p2', 'Bob'],
  ['p3', 'Cara'],
  ['p4', 'Dan'],
]);

describe('thirteen events', () => {
  it('emits breaker toast when a 2 is broken with a transfer', () => {
    const prev = makeView({
      lastPlay: { player: 'p2', cards: ['2H'], comboKind: 'single', length: 1 },
    });
    const next = makeView({
      lastPlay: {
        player: 'p3',
        cards: ['6S', '6C', '7S', '7C', '8S', '8C'],
        comboKind: 'pair_run_3',
        length: 6,
      },
      transfers: [{ from: 'p2', to: 'p3', amount: 2, reason: 'breaker-on-2' }],
    });

    expect(detectBreakerToast(null, next, NAMES)).toBeNull();
    expect(detectBreakerToast(prev, next, NAMES)).toEqual({
      title: 'Breaker! 2 of hearts broken',
      description: 'Cara broke Bob (+2 pts)',
      variant: 'success',
    });
  });

  it('emits breaker toast when a chop-on-chop replaces the debt', () => {
    const prev = makeView({
      transfers: [{ from: 'p2', to: 'p3', amount: 2, reason: 'breaker-on-2' }],
    });
    const next = makeView({
      transfers: [{ from: 'p3', to: 'p4', amount: 3, reason: 'breaker-on-2' }],
    });

    expect(detectBreakerToast(prev, next, NAMES)?.description).toBe('Dan broke Cara (+3 pts)');
  });

  it('emits breaker toast for breaker-over-breaker without transfer', () => {
    const prev = makeView({
      lastPlay: {
        player: 'p2',
        cards: ['6S', '6C', '7S', '7C', '8S', '8C'],
        comboKind: 'pair_run_3',
        length: 6,
      },
    });
    const next = makeView({
      lastPlay: {
        player: 'p4',
        cards: ['9S', '9C', '9D', '9H'],
        comboKind: 'quad',
        length: 4,
      },
    });

    expect(detectBreakerToast(prev, next, NAMES)).toEqual({
      title: 'Breaker! Dan played Quad (breaker)',
      variant: 'success',
    });
  });

  it('emits knock-out toast when a player is knocked out', () => {
    const prev = makeView({ knockedOut: [] });
    const next = makeView({ knockedOut: ['p4'] });

    expect(detectKnockoutToast(prev, next, NAMES)).toEqual({
      title: 'Knock-out! Dan knocked out',
      description: 'Pays the knock-out amount plus any held 2s',
      variant: 'danger',
    });
  });
});

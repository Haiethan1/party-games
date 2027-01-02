import { describe, expect, it } from 'vitest';
import type { ThirteenView } from '@party-games/thirteen';
import { thirteen } from '../games/thirteen.js';
import {
  announceThirteen,
  detectBreakerToast,
  detectKnockoutToast,
  detectCues,
  detectPileTaker,
} from './events.js';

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
    instantWins: {},
    rankings: null,
    transfers: [],
    history: [],
    earlierPlays: [],
    pointDeltas: null,
    payments: [],
    over: false,
    ...overrides,
    pile:
      overrides.pile ??
      (overrides.lastPlay === undefined ? [] : overrides.lastPlay ? [overrides.lastPlay] : []),
  };
}

const NAMES = new Map([
  ['p1', 'Alice'],
  ['p2', 'Bob'],
  ['p3', 'Cara'],
  ['p4', 'Dan'],
]);

describe('sound and visual cues', () => {
  const play = { player: 'p2', cards: ['2H'], comboKind: 'single' as const, length: 1 };
  const breaker = {
    player: 'p3',
    cards: ['9S', '9C', '9D', '9H'],
    comboKind: 'quad' as const,
    length: 4,
  };
  it('detects trick-ending and repeated passes without relying on passed', () => {
    const prev = makeView({ lastPlay: play, currentTurn: 'p3', passed: ['p4'] });
    expect(detectCues(prev, makeView({ currentTurn: 'p2', passed: [] }), null)).toEqual(['pass']);
    expect(
      detectCues(prev, makeView({ lastPlay: play, currentTurn: 'p4', passed: ['p4'] }), null),
    ).toEqual(['pass']);
    expect(detectCues(prev, prev, null)).toEqual([]);
  });
  it('detects a play even when the trick resets, and distinguishes chops and led breakers', () => {
    const prev = makeView({ lastPlay: play });
    const counts = { p1: 1, p2: 1, p3: 0, p4: 1 };
    expect(detectCues(prev, makeView({ handCounts: counts }), null)).toEqual(['play']);
    expect(detectCues(prev, makeView({ handCounts: counts, lastPlay: breaker }), null)).toEqual([
      'chop',
    ]);
    expect(
      detectCues(makeView(), makeView({ handCounts: counts, lastPlay: breaker }), null),
    ).toEqual(['play']);
    const before = makeView({
      lastPlay: breaker,
      transfers: [{ from: 'p2', to: 'p3', amount: 2, reason: 'breaker-on-2' }],
    });
    const after = makeView({
      handCounts: counts,
      transfers: [{ from: 'p3', to: 'p4', amount: 3, reason: 'breaker-on-2' }],
    });
    expect(detectCues(before, after, null)).toEqual(['chop']);
  });
  it('handles fresh deals with carried leads, spectators, reconnects and game over', () => {
    const deal = makeView({
      handCounts: { p1: 13, p2: 13, p3: 13, p4: 13 },
      isFirstPlayOfGame: false,
    });
    expect(detectCues(null, deal, 'p1', true)).toEqual(['deal', 'turn']);
    expect(detectCues(null, deal, 'p2', true)).toEqual(['deal', 'otherTurn']);
    expect(detectCues(null, deal, null, true)).toEqual(['deal']);
    expect(detectCues(null, deal, 'p1', false)).toEqual(['deal', 'turn']);
    expect(detectCues(makeView({ over: true }), deal, null)).toEqual(['deal']);
    expect(detectCues(null, makeView(), null)).toEqual([]);
    expect(detectCues(null, makeView(), 'p1')).toEqual(['turn']);
    expect(detectCues(null, makeView(), 'p1', false)).toEqual(['turn']);
    expect(detectCues(makeView(), makeView({ over: true }), 'p1')).toEqual(['win']);
  });
  it('emits distinct turn cues for self and other transitions only', () => {
    const p1Turn = makeView({ currentTurn: 'p1' });
    const p2Turn = makeView({ currentTurn: 'p2' });
    const p3Turn = makeView({ currentTurn: 'p3' });
    // self -> other
    expect(detectCues(p1Turn, p2Turn, 'p1')).toEqual(['otherTurn']);
    // other -> self
    expect(detectCues(p2Turn, p1Turn, 'p1')).toEqual(['turn']);
    // other -> other
    expect(detectCues(p2Turn, p3Turn, 'p1')).toEqual(['otherTurn']);
    // identical view (no cues)
    expect(detectCues(p1Turn, p1Turn, 'p1')).toEqual([]);
    expect(detectCues(p2Turn, p2Turn, 'p1')).toEqual([]);
    // action cue comes before turn cue
    const play = { player: 'p1', cards: ['3S'], comboKind: 'single' as const, length: 1 };
    const afterPlay = makeView({
      currentTurn: 'p2',
      lastPlay: play,
      handCounts: { p1: 0, p2: 1, p3: 1, p4: 1 },
    });
    expect(detectCues(p1Turn, afterPlay, 'p1')).toEqual(['play', 'otherTurn']);
    expect(detectCues(p1Turn, afterPlay, 'p2')).toEqual(['play', 'turn']);
    // game over emits no turn cue
    expect(detectCues(p1Turn, makeView({ over: true, currentTurn: 'p2' }), 'p1')).toEqual(['win']);
    // spectator (selfId null) emits no turn cues
    expect(detectCues(p1Turn, p2Turn, null)).toEqual([]);
    expect(detectCues(p2Turn, p1Turn, null)).toEqual([]);
  });
});

describe('win and pile alerts', () => {
  it('clears the pile toast when the game ends with a winner', () => {
    const prev = makeView();
    const ranked = makeView({ over: true, rankings: ['p2', 'p1'] });
    const instant = makeView({ over: true, instantWins: { p3: 'six_pairs' }, rankings: ['p2'] });
    expect(thirteen.room.update(prev, ranked, NAMES, 'p1').winner).toEqual({ playerId: 'p2' });
    expect(thirteen.room.update(prev, instant, NAMES, 'p1').winner).toEqual({ playerId: 'p3' });
    expect(
      thirteen.room.update(prev, makeView({ over: true }), NAMES, 'p1').winner,
    ).toBeUndefined();
    expect(thirteen.room.update(ranked, ranked, NAMES, 'p1').winner).toBeUndefined();
  });

  it('cues an instant win only after seeing the lobby', () => {
    const finished = makeView({ over: true });
    expect(detectCues(null, finished, null, true)).toEqual(['win']);
    expect(detectCues(null, finished, null, false)).toEqual([]);
    expect(detectCues(finished, finished, null, true)).toEqual([]);
  });

  it('surfaces the pile taker as a replaceable toast without a win cue', () => {
    const prev = makeView({
      currentTurn: 'p1',
      lastPlay: { player: 'p2', cards: ['2H'], comboKind: 'single', length: 1 },
    });
    const next = makeView({ trickLeader: 'p2' });
    expect(thirteen.room.update(prev, next, NAMES, 'p1').winner).toEqual({
      playerId: 'p2',
      toast: { title: 'Bob took the pile', variant: 'success' },
    });
    expect(thirteen.room.update(prev, next, NAMES, 'p2').winner?.toast?.title).toBe(
      'You took the pile',
    );
    expect(thirteen.room.update(prev, next, NAMES, 'p1').cues).not.toContain('win');
  });

  it('does not identify a pile taker when a restart was missed', () => {
    const prev = makeView({
      lastPlay: { player: 'p2', cards: ['2H'], comboKind: 'single', length: 1 },
    });
    const next = makeView({
      handCounts: { p1: 13, p2: 13, p3: 13, p4: 13 },
      trickLeader: 'p2',
    });
    expect(detectPileTaker(prev, next)).toBeNull();
  });

  it('identifies a pile taken by a pass or a play, including a player who went out', () => {
    const lastPlay = { player: 'p2', cards: ['2H'], comboKind: 'single' as const, length: 1 };
    const prev = makeView({ currentTurn: 'p1', lastPlay });
    expect(detectPileTaker(prev, makeView({ trickLeader: 'p2' }))).toBe('p2');
    expect(
      detectPileTaker(
        prev,
        makeView({
          handCounts: { p1: 0, p2: 1, p3: 1, p4: 1 },
          finishedOrder: ['p1'],
          trickLeader: 'p2',
        }),
      ),
    ).toBe('p1');
    expect(
      detectPileTaker(
        makeView({ currentTurn: 'p1' }),
        makeView({
          handCounts: { p1: 0, p2: 1, p3: 1, p4: 1 },
          finishedOrder: ['p1'],
          trickLeader: 'p2',
        }),
      ),
    ).toBe('p1');
    expect(detectPileTaker(prev, makeView({ over: true }))).toBeNull();
    expect(
      detectPileTaker(
        prev,
        makeView({ handCounts: { p1: 0, p2: 0, p3: 1, p4: 1 }, trickLeader: 'p2' }),
      ),
    ).toBeNull();
    expect(detectPileTaker(prev, makeView({ trickLeader: 'p3' }))).toBeNull();
  });
});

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

describe('screen reader announcements', () => {
  it('announces new hands, self and spectator turns, and ignores unchanged views', () => {
    const deal = makeView({ handCounts: { p1: 13, p2: 13, p3: 13, p4: 13 } });
    expect(announceThirteen(null, deal, NAMES, 'p1')).toBe('New hand. You lead this hand.');
    expect(announceThirteen(null, deal, NAMES, null)).toBe('New hand. Alice leads this hand.');
    expect(announceThirteen(deal, deal, NAMES, 'p1')).toBeUndefined();
  });
  it('announces a play, finish, turn and passes', () => {
    const prev = makeView();
    const play = makeView({
      lastPlay: { player: 'p1', cards: ['3S'], comboKind: 'single', length: 1 },
      currentTurn: 'p2',
      finishedOrder: ['p1'],
      handCounts: { p1: 0, p2: 1, p3: 1, p4: 1 },
    });
    expect(announceThirteen(prev, play, NAMES, 'p1')).toBe(
      "You played Single: 3 of spades. You finished 1st. Bob's turn.",
    );
    expect(
      announceThirteen(play, makeView({ ...play, currentTurn: 'p3', passed: ['p2'] }), NAMES, null),
    ).toBe("Bob passed. Cara's turn.");
  });
  it('announces a play that ends the trick at once', () => {
    const prev = makeView({
      currentTurn: 'p4',
      lastPlay: { player: 'p1', cards: ['3S'], comboKind: 'single', length: 1 },
      finishedOrder: ['p1'],
      handCounts: { p1: 0, p2: 2, p3: 2, p4: 2 },
    });
    const next = makeView({ ...prev, lastPlay: null, handCounts: { p1: 0, p2: 2, p3: 2, p4: 1 } });
    expect(announceThirteen(prev, next, NAMES, 'p4')).toBe(
      'You played 1 card. You lead this hand.',
    );
  });
  it('announces why the pile cleared and who leads next', () => {
    const lastPlay = { player: 'p2', cards: ['4S'], comboKind: 'single' as const, length: 1 };
    const prev = makeView({ currentTurn: 'p1', lastPlay });
    const next = makeView({ currentTurn: 'p2', lastPlay: null, earlierPlays: [lastPlay] });
    expect(announceThirteen(prev, next, NAMES, 'p4')).toBe(
      'Alice passed. Pile cleared. Bob leads next: everyone else passed on their single.',
    );
  });
  it('announces all instant winners', () => {
    const over = makeView({
      over: true,
      instantWins: { p1: 'six_pairs', p2: 'six_pairs' },
    });
    expect(announceThirteen(null, over, NAMES, null)).toBe('Alice and Bob win immediately.');
  });
});

import { describe, expect, it } from 'vitest';
import { announceChallenge24, challenge24 } from './challenge24.js';

describe('Challenge 24 room effects', () => {
  it('does not deal when loading a finished game', () => {
    const next = { wins: { p1: 1 }, round: 2, over: true } as never;
    expect(challenge24.room.update(null, next, new Map([['p1', 'Alex']]), null).cues).not.toContain(
      'deal',
    );
  });

  it('plays the win before the deal when the score and round advance together', () => {
    const previous = { wins: { p1: 0 }, round: 1, over: false } as never;
    const next = { wins: { p1: 1 }, round: 2, over: false } as never;
    expect(challenge24.room.update(previous, next, new Map([['p1', 'Alex']]), null).cues).toEqual([
      'win',
      'deal',
    ]);
  });
});

describe('Challenge 24 announcements', () => {
  const names = new Map([['p1', 'Alex']]);
  const before = {
    players: ['p1'],
    wins: { p1: 0 },
    round: 0,
    rounds: 2,
    hand: [1, 2, 3, 4],
    pool: 0,
    over: false,
  };
  it('announces winners and new rounds, including an unsolved round', () => {
    const next = { ...before, wins: { p1: 1 }, round: 1, hand: [2, 3, 4, 5] };
    expect(announceChallenge24(before, next, names, 'p1')).toBe(
      'You won the hand. Round 2 of 2. Numbers: 2, 3, 4, 5.',
    );
    expect(announceChallenge24(before, { ...next, wins: before.wins }, names, null)).toBe(
      'Round 2 of 2. Numbers: 2, 3, 4, 5.',
    );
    expect(announceChallenge24(before, before, names, null)).toBeUndefined();
  });
  it('announces a final round winner without a new round', () => {
    expect(
      announceChallenge24(before, { ...before, wins: { p1: 1 }, over: true }, names, null),
    ).toBe('Alex won the hand.');
  });
  it('includes the accepted expression when lastRound has a winner', () => {
    const next = {
      ...before,
      wins: { p1: 1 },
      round: 1,
      hand: [2, 3, 4, 5],
      lastRound: { winner: 'p1', expression: '6 * 4 / (2 - 1)' },
    };
    expect(announceChallenge24(before, next, names, 'p1')).toBe(
      'You won the hand with 6 × 4 ÷ (2 − 1). Round 2 of 2. Numbers: 2, 3, 4, 5.',
    );
    expect(announceChallenge24(before, next, names, null)).toBe(
      'Alex won the hand with 6 × 4 ÷ (2 − 1). Round 2 of 2. Numbers: 2, 3, 4, 5.',
    );
  });
  it('announces timeout when nobody solved a middle or final round', () => {
    const middleTimeout = {
      ...before,
      round: 1,
      hand: [2, 3, 4, 5],
      lastRound: { winner: null, expression: null },
    };
    expect(announceChallenge24(before, middleTimeout, names, 'p1')).toBe(
      'Nobody solved round 1. Round 2 of 2. Numbers: 2, 3, 4, 5.',
    );

    const finalPrev = { ...before, round: 1, hand: [2, 3, 4, 5] };
    const finalTimeout = {
      ...finalPrev,
      round: 2,
      over: true,
      lastRound: { winner: null, expression: null },
    };
    expect(announceChallenge24(finalPrev, finalTimeout, names, 'p1')).toBe(
      'Nobody solved round 2.',
    );
  });
});

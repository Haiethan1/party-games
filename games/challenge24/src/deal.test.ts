import { createRng } from '@party-games/game-kit';
import { describe, expect, it } from 'vitest';
import { dealHand } from './deal.js';
import { checkAnswer } from './expression.js';
import { isSolvable, solve } from './solver.js';

describe('dealHand', () => {
  it('always deals solvable 4-number hands in 1..maxNumber across 300 seeds', () => {
    for (let i = 0; i < 300; i++) {
      const hand = dealHand(createRng(`deal-seed-${i}`), 9);
      expect(hand).toHaveLength(4);
      for (const n of hand) {
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeGreaterThanOrEqual(1);
        expect(n).toBeLessThanOrEqual(9);
      }
      expect(isSolvable(hand)).toBe(true);
      const sol = solve(hand);
      expect(sol).not.toBeNull();
      expect(checkAnswer(sol as string, hand)).toEqual({ ok: true });
    }
  });

  it('is deterministic for identical rng seeds', () => {
    const a = dealHand(createRng('deterministic-1'), 9);
    const b = dealHand(createRng('deterministic-1'), 9);
    expect(a).toEqual(b);
  });

  it('supports maxNumber=3 and larger maxNumber with deterministic fallback', () => {
    const small = dealHand(createRng('small-max'), 3);
    expect(small).toHaveLength(4);
    expect(small.every((n) => n >= 1 && n <= 3)).toBe(true);
    expect(isSolvable(small)).toBe(true);

    // Large maxNumber where random picks are unlikely to solve 24 -> exercises fallback cleanly
    const huge = dealHand(createRng('huge-max'), 1_000_000);
    expect(huge).toHaveLength(4);
    expect(huge.every((n) => n >= 1 && n <= 1_000_000)).toBe(true);
    expect(isSolvable(huge)).toBe(true);
  });

  it('rejects maxNumber < 3 or non-integer', () => {
    expect(() => dealHand(createRng('bad'), 2)).toThrow(RangeError);
    expect(() => dealHand(createRng('bad'), 9.5)).toThrow(RangeError);
  });
});

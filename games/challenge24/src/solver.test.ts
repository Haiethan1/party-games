import { describe, expect, it } from 'vitest';
import { checkAnswer } from './expression.js';
import { isSolvable, solve } from './solver.js';

describe('solver', () => {
  it('finds valid solutions accepted by checkAnswer for solvable hands', () => {
    const solvableHands = [
      [1, 2, 3, 4],
      [3, 3, 8, 8],
      [1, 5, 5, 5],
      [1, 3, 4, 6],
      [4, 4, 7, 7],
      [2, 2, 2, 3],
      [3, 3, 3, 3],
      [12, 2, 1, 1],
      [6, 6, 6, 6],
    ];

    for (const hand of solvableHands) {
      const solution = solve(hand);
      expect(solution, `expected solution for [${hand.join(', ')}]`).not.toBeNull();
      expect(isSolvable(hand)).toBe(true);
      expect(checkAnswer(solution as string, hand)).toEqual({ ok: true });
    }
  });

  it('returns null and false for unsolvable or malformed hands', () => {
    const unsolvableHands = [
      [1, 1, 1, 1],
      [1, 1, 1, 2],
      [2, 2, 2, 2],
      [1, 1, 1, 3],
      [1, 2, 3],
      [1, 2, 3, 4, 5],
      [1.5, 2, 3, 4],
    ];

    for (const hand of unsolvableHands) {
      expect(solve(hand)).toBeNull();
      expect(isSolvable(hand)).toBe(false);
    }
  });
});

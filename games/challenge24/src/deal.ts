import type { Rng } from '@party-games/game-kit';
import { isSolvable } from './solver.js';

const MAX_DEAL_ATTEMPTS = 256;

/**
 * Deal 4 integers in 1..maxNumber that have a valid Challenge 24 solution.
 * Deterministic for a given rng stream; falls back deterministically after a bounded attempt count.
 */
export function dealHand(rng: Rng, maxNumber = 9): number[] {
  if (!Number.isInteger(maxNumber) || maxNumber < 3) {
    throw new RangeError(`maxNumber must be an integer >= 3, got ${maxNumber}`);
  }

  for (let attempt = 0; attempt < MAX_DEAL_ATTEMPTS; attempt++) {
    const hand = [
      1 + rng.int(maxNumber),
      1 + rng.int(maxNumber),
      1 + rng.int(maxNumber),
      1 + rng.int(maxNumber),
    ];
    if (isSolvable(hand)) {
      return hand;
    }
  }

  return maxNumber >= 4 ? [1, 2, 3, 4] : [3, 3, 3, 3];
}

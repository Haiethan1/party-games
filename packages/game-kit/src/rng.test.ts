import { describe, expect, it } from 'vitest';
import { createRng, rngFor } from './rng.js';

describe('createRng', () => {
  it('produces identical sequences for the same seed', () => {
    const a = createRng('seed-alpha');
    const b = createRng('seed-alpha');

    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('produces different sequences for different seeds', () => {
    const a = createRng('seed-1');
    const b = createRng('seed-2');

    const seqA = Array.from({ length: 10 }, () => a.next());
    const seqB = Array.from({ length: 10 }, () => b.next());
    expect(seqA).not.toEqual(seqB);
  });

  it('generates integers within [0, maxExclusive) and rejects invalid bounds', () => {
    const rng = createRng('int-bounds');
    for (let i = 0; i < 200; i++) {
      const value = rng.int(7);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(7);
    }

    expect(rng.int(1)).toBe(0);

    for (const bad of [0, -1, -100, 1.5, NaN, Infinity, -Infinity]) {
      expect(() => rng.int(bad)).toThrow(RangeError);
    }
  });

  it('shuffles into a deterministic permutation without mutating the input', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const snapshot = [...input];

    const a = createRng('shuffle-seed').shuffle(input);
    const b = createRng('shuffle-seed').shuffle(input);

    expect(input).toEqual(snapshot);
    expect(a).toEqual(b);
    expect(a).not.toEqual(input);
    expect([...a].sort((x, y) => x - y)).toEqual(input);
  });

  it('picks elements deterministically and rejects empty arrays', () => {
    const items = ['a', 'b', 'c', 'd'];
    const r1 = createRng('pick-seed');
    const r2 = createRng('pick-seed');

    const picks1 = Array.from({ length: 10 }, () => r1.pick(items));
    const picks2 = Array.from({ length: 10 }, () => r2.pick(items));
    expect(picks1).toEqual(picks2);
    for (const item of picks1) {
      expect(items).toContain(item);
    }

    expect(() => r1.pick([])).toThrow(RangeError);
  });
});

describe('rngFor', () => {
  it('provides independent deterministic streams per step', () => {
    const s0a = rngFor('game-99', 0);
    const s0b = rngFor('game-99', 0);
    const s1 = rngFor('game-99', 1);

    // Advancing s0a must not perturb s1 or s0b
    const draw0 = [s0a.next(), s0a.next(), s0a.next()];
    const draw1 = [s1.next(), s1.next(), s1.next()];
    const draw0Again = [s0b.next(), s0b.next(), s0b.next()];

    expect(draw0).toEqual(draw0Again);
    expect(draw0).not.toEqual(draw1);

    // Matches createRng(seed + ':' + step)
    const direct = createRng('game-99:1');
    expect([direct.next(), direct.next(), direct.next()]).toEqual(draw1);
  });
});

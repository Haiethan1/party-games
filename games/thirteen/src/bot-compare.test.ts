import { describe, expect, it } from 'vitest';
import { compareBots } from './bot-compare.js';

describe('compareBots', () => {
  it('Hard clearly outperforms Normal and Easy clearly underperforms Normal on rotated seeded deals', () => {
    const result = compareBots('bot-compare-311', 120, false);
    expect(result.playedDeals).toBeGreaterThan(100);
    expect(result.hard.games).toBe(result.playedDeals * 4);
    expect(result.easy.games).toBe(result.playedDeals * 4);
    // Neutral finish position is 2.5 (lower is better).
    expect(result.hard.meanFinish).toBeLessThan(2.35);
    expect(result.easy.meanFinish).toBeGreaterThan(2.65);

    // Reproducible on same seed.
    const repeat = compareBots('bot-compare-311', 20, false);
    const repeat2 = compareBots('bot-compare-311', 20, false);
    expect(repeat2.hard.meanFinish).toBe(repeat.hard.meanFinish);
    expect(repeat2.hard.finishCounts).toEqual(repeat.hard.finishCounts);
    expect(repeat2.easy.meanFinish).toBe(repeat.easy.meanFinish);
    expect(repeat2.easy.finishCounts).toEqual(repeat.easy.finishCounts);
  }, 20_000);
});

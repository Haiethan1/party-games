import { describe, expect, it } from 'vitest';
import { TokenBucket } from './rateLimit.js';

describe('TokenBucket', () => {
  it('defaults to capacity 20 and refill 10/sec', () => {
    let nowMs = 1_000;
    const bucket = new TokenBucket({ now: () => nowMs });
    expect(bucket.capacity).toBe(20);
    expect(bucket.refillPerSec).toBe(10);

    for (let i = 0; i < 20; i++) {
      expect(bucket.consume()).toBe(true);
    }
    expect(bucket.consume()).toBe(false);

    // 100ms at 10/sec -> 1 token
    nowMs += 100;
    expect(bucket.consume()).toBe(true);
    expect(bucket.consume()).toBe(false);

    // 500ms at 10/sec -> 5 tokens
    nowMs += 500;
    for (let i = 0; i < 5; i++) {
      expect(bucket.consume()).toBe(true);
    }
    expect(bucket.consume()).toBe(false);

    // Long idle caps at capacity 20
    nowMs += 60_000;
    expect(bucket.available()).toBe(20);
  });

  it('supports custom capacity, refill rate, and multi-token cost', () => {
    let nowMs = 0;
    const bucket = new TokenBucket({ capacity: 5, refillPerSec: 2, now: () => nowMs });
    expect(bucket.consume(3)).toBe(true);
    expect(bucket.consume(3)).toBe(false);
    expect(bucket.consume(2)).toBe(true);

    nowMs += 1_000;
    expect(bucket.available()).toBe(2);
    expect(bucket.consume(2)).toBe(true);
  });

  it('rejects invalid parameters', () => {
    expect(() => new TokenBucket({ capacity: 0 })).toThrow(RangeError);
    expect(() => new TokenBucket({ refillPerSec: -1 })).toThrow(RangeError);
    const bucket = new TokenBucket();
    expect(() => bucket.consume(0)).toThrow(RangeError);
  });
});

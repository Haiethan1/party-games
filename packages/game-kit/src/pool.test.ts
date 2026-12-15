import { describe, expect, it } from 'vitest';
import { stakeAll, newPool, refundPool, takePool } from './pool.js';

const sum = (balance: Record<string, number>) => Object.values(balance).reduce((a, b) => a + b, 0);

describe('Pool', () => {
  it('collects a stake from everyone and pays it all to one winner, staying zero-sum', () => {
    let p = stakeAll(newPool(['a', 'b', 'c']));
    expect(p.pool).toBe(3);
    expect(p.balance).toEqual({ a: -1, b: -1, c: -1 });
    p = takePool(p, 'b');
    expect(p.pool).toBe(0);
    expect(p.balance).toEqual({ a: -1, b: 2, c: -1 });
    expect(sum(p.balance)).toBe(0);
  });

  it('carries an unclaimed pool into the next one', () => {
    let p = stakeAll(stakeAll(newPool(['a', 'b'])));
    expect(p.pool).toBe(4);
    p = takePool(p, 'a');
    expect(p.balance).toEqual({ a: 2, b: -2 });
  });

  it('refunds what nobody took, leaving the pool empty', () => {
    const p = refundPool(stakeAll(stakeAll(newPool(['a', 'b', 'c']))));
    expect(p.pool).toBe(0);
    expect(p.balance).toEqual({ a: 0, b: 0, c: 0 });
  });

  it('refuses a winner who is not in the pool, and does not change its input', () => {
    const p = stakeAll(newPool(['a', 'b']));
    expect(() => takePool(p, 'z')).toThrow();
    expect(p.pool).toBe(2);
  });
});

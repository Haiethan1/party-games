import { describe, expect, it } from 'vitest';
import { viewLeaves } from './contract.js';

describe('viewLeaves', () => {
  it('collects exact leaves so a secret "2" does not match "p2"', () => {
    const leaves = viewLeaves({ who: 'p2', hand: ['AS', 7], nested: { ok: true } });
    expect(leaves.has('2')).toBe(false);
    expect(leaves.has('AS')).toBe(true);
    expect(leaves.has('7')).toBe(true);
    expect(leaves.has('true')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { Fraction } from './fraction.js';

describe('Fraction', () => {
  it('normalizes signs, zeros, and greatest common divisors', () => {
    const a = new Fraction(-6, -8);
    expect(a.num).toBe(3n);
    expect(a.den).toBe(4n);

    const b = new Fraction(6, -8);
    expect(b.num).toBe(-3n);
    expect(b.den).toBe(4n);

    const zero = new Fraction(0, -5);
    expect(zero.num).toBe(0n);
    expect(zero.den).toBe(1n);
    expect(zero.equals(0)).toBe(true);
  });

  it('performs exact add, sub, mul, and div arithmetic', () => {
    const oneThird = new Fraction(1, 3);
    const twoFifths = new Fraction(2, 5);

    expect(oneThird.add(twoFifths).equals(new Fraction(11, 15))).toBe(true);
    expect(oneThird.sub(twoFifths).equals(new Fraction(-1, 15))).toBe(true);
    expect(oneThird.mul(twoFifths).equals(new Fraction(2, 15))).toBe(true);
    expect(oneThird.div(twoFifths).equals(new Fraction(5, 6))).toBe(true);

    // Classic Challenge 24 fraction puzzle: 8 / (3 - 8 / 3) = 24
    const eight = new Fraction(8);
    const three = new Fraction(3);
    const result = eight.div(three.sub(eight.div(three)));
    expect(result.equals(24)).toBe(true);
    expect(result.equals(24n)).toBe(true);
    expect(result.toString()).toBe('24');
  });

  it('preserves exact BigInt precision beyond safe JS integers', () => {
    const big = new Fraction(10n ** 30n, 3n);
    const res = big.mul(new Fraction(3n)).sub(new Fraction(10n ** 30n - 24n));
    expect(res.equals(24)).toBe(true);
  });

  it('throws on zero denominator or division by zero', () => {
    expect(() => new Fraction(1, 0)).toThrow();
    expect(() => new Fraction(0, 0n)).toThrow();
    expect(() => new Fraction(5).div(new Fraction(0))).toThrow();
  });

  it('rejects non-integer numbers in constructor and returns false in equals', () => {
    expect(() => new Fraction(1.5)).toThrow();
    expect(() => new Fraction(1, 2.5)).toThrow();
    expect(() => new Fraction(NaN)).toThrow();

    const half = new Fraction(1, 2);
    expect(half.equals(0.5)).toBe(false);
    expect(half.equals(NaN)).toBe(false);
    expect(half.equals(1)).toBe(false);
    expect(half.equals(new Fraction(2, 4))).toBe(true);
    expect(half.toString()).toBe('1/2');
  });
});

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function toBigInt(value: bigint | number): bigint {
  if (typeof value === 'bigint') {
    return value;
  }
  if (!Number.isInteger(value)) {
    throw new RangeError(`Expected an integer for Fraction, got ${value}`);
  }
  return BigInt(value);
}

/** Exact rational number backed by normalized BigInt numerator and positive denominator. */
export class Fraction {
  readonly num: bigint;
  readonly den: bigint;

  constructor(num: bigint | number, den: bigint | number = 1n) {
    let n = toBigInt(num);
    let d = toBigInt(den);
    if (d === 0n) {
      throw new RangeError('Division by zero');
    }
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const divisor = gcd(n, d);
    this.num = n / divisor;
    this.den = d / divisor;
  }

  static from(value: number | bigint | Fraction): Fraction {
    return value instanceof Fraction ? value : new Fraction(value);
  }

  add(other: Fraction): Fraction {
    return new Fraction(this.num * other.den + other.num * this.den, this.den * other.den);
  }

  sub(other: Fraction): Fraction {
    return new Fraction(this.num * other.den - other.num * this.den, this.den * other.den);
  }

  mul(other: Fraction): Fraction {
    return new Fraction(this.num * other.num, this.den * other.den);
  }

  div(other: Fraction): Fraction {
    if (other.num === 0n) {
      throw new RangeError('Division by zero');
    }
    return new Fraction(this.num * other.den, this.den * other.num);
  }

  equals(other: number | bigint | Fraction): boolean {
    if (other instanceof Fraction) {
      return this.num === other.num && this.den === other.den;
    }
    if (typeof other === 'bigint') {
      return this.den === 1n && this.num === other;
    }
    if (!Number.isInteger(other)) {
      return false;
    }
    return this.den === 1n && this.num === BigInt(other);
  }

  toString(): string {
    return this.den === 1n ? `${this.num}` : `${this.num}/${this.den}`;
  }
}

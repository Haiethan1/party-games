import type { BinaryOp } from './expression.js';
import { Fraction } from './fraction.js';

const OPS: readonly BinaryOp[] = ['+', '-', '*', '/'];

function applyOp(a: Fraction, op: BinaryOp, b: Fraction): Fraction | null {
  switch (op) {
    case '+':
      return a.add(b);
    case '-':
      return a.sub(b);
    case '*':
      return a.mul(b);
    case '/':
      return b.num === 0n ? null : a.div(b);
  }
}

function uniquePermutations4(
  hand: readonly [number, number, number, number],
): [number, number, number, number][] {
  const results: [number, number, number, number][] = [];
  const seen = new Set<string>();
  const used = [false, false, false, false];
  const current: number[] = [];

  const backtrack = (): void => {
    if (current.length === 4) {
      const tuple = [
        current[0] as number,
        current[1] as number,
        current[2] as number,
        current[3] as number,
      ] as [number, number, number, number];
      const key = tuple.join(',');
      if (!seen.has(key)) {
        seen.add(key);
        results.push(tuple);
      }
      return;
    }
    for (let i = 0; i < 4; i++) {
      if (used[i]) {
        continue;
      }
      used[i] = true;
      current.push(hand[i] as number);
      backtrack();
      current.pop();
      used[i] = false;
    }
  };

  backtrack();
  return results;
}

function tryParenthesizations(
  nums: readonly [number, number, number, number],
  op1: BinaryOp,
  op2: BinaryOp,
  op3: BinaryOp,
): string | null {
  const [n0, n1, n2, n3] = nums;
  const a = new Fraction(n0);
  const b = new Fraction(n1);
  const c = new Fraction(n2);
  const d = new Fraction(n3);

  // 1. ((a op1 b) op2 c) op3 d
  const ab = applyOp(a, op1, b);
  if (ab) {
    const abc = applyOp(ab, op2, c);
    if (abc) {
      const r = applyOp(abc, op3, d);
      if (r?.equals(24)) {
        return `((${n0} ${op1} ${n1}) ${op2} ${n2}) ${op3} ${n3}`;
      }
    }
  }

  // 2. (a op1 (b op2 c)) op3 d
  const bc = applyOp(b, op2, c);
  if (bc) {
    const abc = applyOp(a, op1, bc);
    if (abc) {
      const r = applyOp(abc, op3, d);
      if (r?.equals(24)) {
        return `(${n0} ${op1} (${n1} ${op2} ${n2})) ${op3} ${n3}`;
      }
    }
  }

  // 3. (a op1 b) op2 (c op3 d)
  const cd = applyOp(c, op3, d);
  if (ab && cd) {
    const r = applyOp(ab, op2, cd);
    if (r?.equals(24)) {
      return `(${n0} ${op1} ${n1}) ${op2} (${n2} ${op3} ${n3})`;
    }
  }

  // 4. a op1 ((b op2 c) op3 d)
  if (bc) {
    const bcd = applyOp(bc, op3, d);
    if (bcd) {
      const r = applyOp(a, op1, bcd);
      if (r?.equals(24)) {
        return `${n0} ${op1} ((${n1} ${op2} ${n2}) ${op3} ${n3})`;
      }
    }
  }

  // 5. a op1 (b op2 (c op3 d))
  if (cd) {
    const bcd = applyOp(b, op2, cd);
    if (bcd) {
      const r = applyOp(a, op1, bcd);
      if (r?.equals(24)) {
        return `${n0} ${op1} (${n1} ${op2} (${n2} ${op3} ${n3}))`;
      }
    }
  }

  return null;
}

/** Find one valid Challenge 24 expression for the 4-number hand, or null if unsolvable. */
export function solve(hand: readonly number[]): string | null {
  if (hand.length !== 4 || !hand.every((n) => Number.isInteger(n))) {
    return null;
  }
  const tuple = hand as readonly [number, number, number, number];
  const perms = uniquePermutations4(tuple);

  for (const perm of perms) {
    for (const op1 of OPS) {
      for (const op2 of OPS) {
        for (const op3 of OPS) {
          const found = tryParenthesizations(perm, op1, op2, op3);
          if (found !== null) {
            return found;
          }
        }
      }
    }
  }
  return null;
}

/** Return true if the 4-number hand has at least one valid Challenge 24 solution. */
export function isSolvable(hand: readonly number[]): boolean {
  return solve(hand) !== null;
}

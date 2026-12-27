import { describe, expect, it } from 'vitest';
import { MAX_EXPRESSION_LENGTH, checkAnswer, evaluate, numbersUsed, parse } from './expression.js';

interface AnswerCase {
  name: string;
  expr: string;
  hand: number[];
  ok: boolean;
}

const ANSWER_CASES: AnswerCase[] = [
  // Valid expressions
  { name: 'simple multiplication', expr: '1 * 2 * 3 * 4', hand: [1, 2, 3, 4], ok: true },
  { name: 'mixed ops and parens', expr: '(1 + 2 + 3) * 4', hand: [4, 3, 2, 1], ok: true },
  { name: 'unicode multiply and divide', expr: '8 × (9 ÷ 3)', hand: [8, 9, 3], ok: true },
  { name: 'unicode ops full hand', expr: '(6 × 4) × (2 ÷ 2)', hand: [6, 4, 2, 2], ok: true },
  {
    name: 'fractional intermediate 8/(3-8/3)',
    expr: '8 / (3 - 8 / 3)',
    hand: [3, 3, 8, 8],
    ok: true,
  },
  {
    name: 'fractional intermediate (5-1/5)*5',
    expr: '(5 - 1 / 5) * 5',
    hand: [1, 5, 5, 5],
    ok: true,
  },
  {
    name: 'fractional intermediate 6/(1-3/4)',
    expr: '6 / (1 - 3 / 4)',
    hand: [1, 3, 4, 6],
    ok: true,
  },
  { name: 'multi-digit literals', expr: '12 + 12 + 1 - 1', hand: [12, 12, 1, 1], ok: true },
  {
    name: 'extra whitespace and newlines',
    expr: '  ( 8\t+\n4 ) * ( 4 - 2 ) ',
    hand: [8, 4, 4, 2],
    ok: true,
  },
  { name: 'nested parens', expr: '(((((3 * 8)))) * (2 - 1))', hand: [3, 8, 2, 1], ok: true },
  { name: 'zero intermediate allowed', expr: '4 * 6 + (5 - 5)', hand: [4, 6, 5, 5], ok: true },

  // Invalid: wrong count / reused / wrong numbers
  { name: 'too few numbers', expr: '4 * 6', hand: [4, 6, 1, 1], ok: false },
  { name: 'too many numbers', expr: '1 * 2 * 3 * 4 * 1', hand: [1, 2, 3, 4], ok: false },
  { name: 'reused number', expr: '8 + 8 + 8 + 0', hand: [8, 3, 2, 1], ok: false },
  { name: 'duplicate count mismatch', expr: '6 * 4 * 1 * 1', hand: [6, 4, 1, 2], ok: false },
  { name: 'concatenated digits as multi-digit', expr: '12 * 2', hand: [1, 2, 2, 1], ok: false },
  { name: 'space between digits invalid', expr: '1 2 * 2 * 1', hand: [1, 2, 2, 1], ok: false },

  // Invalid: wrong result or division by zero
  { name: '24 not reached (sum 10)', expr: '1 + 2 + 3 + 4', hand: [1, 2, 3, 4], ok: false },
  { name: '24 not reached (fractional)', expr: '1 + 2 + 3 / 4', hand: [1, 2, 3, 4], ok: false },
  { name: 'direct division by zero', expr: '4 * 6 + 1 / 0', hand: [4, 6, 1, 0], ok: false },
  { name: 'computed division by zero', expr: '6 * 4 / (5 - 5)', hand: [6, 4, 5, 5], ok: false },

  // Invalid: forbidden syntax & injection attempts
  { name: 'unary minus at start', expr: '-1 + 25 + 0 + 0', hand: [1, 25, 0, 0], ok: false },
  { name: 'unary minus in parens', expr: '(-1) + 25 + 0 + 0', hand: [1, 25, 0, 0], ok: false },
  { name: 'unary minus after operator', expr: '25 + -1 + 0 + 0', hand: [25, 1, 0, 0], ok: false },
  { name: 'unary plus', expr: '+6 * 4 * 1 * 1', hand: [6, 4, 1, 1], ok: false },
  { name: 'exponent caret', expr: '2 ^ 3 * 3 * 1', hand: [2, 3, 3, 1], ok: false },
  { name: 'exponent double star', expr: '2 ** 3 * 3 * 1', hand: [2, 3, 3, 1], ok: false },
  { name: 'float literal 1.5', expr: '1.5 * 16 + 0 + 0', hand: [1, 5, 16, 0], ok: false },
  { name: 'float literal 24.0', expr: '24.0 + 0 + 0 + 0', hand: [24, 0, 0, 0], ok: false },
  {
    name: 'implicit multiplication num-paren',
    expr: '4(3 + 3) * 1 * 1',
    hand: [4, 3, 3, 1],
    ok: false,
  },
  {
    name: 'implicit multiplication paren-paren',
    expr: '(4)(6) * 1 * 1',
    hand: [4, 6, 1, 1],
    ok: false,
  },
  {
    name: 'implicit multiplication paren-num',
    expr: '(3 + 3)4 * 1 * 1',
    hand: [3, 3, 4, 1],
    ok: false,
  },
  { name: 'injection process.exit', expr: 'process.exit(1)', hand: [1, 2, 3, 4], ok: false },
  { name: 'injection eval', expr: 'eval("24")', hand: [1, 2, 3, 4], ok: false },
  { name: 'injection arrow function', expr: '(() => 24)()', hand: [1, 2, 3, 4], ok: false },
  { name: 'injection semicolon', expr: '1*2*3*4; 24', hand: [1, 2, 3, 4], ok: false },
  { name: 'empty string', expr: '', hand: [1, 2, 3, 4], ok: false },
  { name: 'whitespace only', expr: '   \t\n  ', hand: [1, 2, 3, 4], ok: false },
  { name: 'empty parens', expr: '() + 24', hand: [1, 2, 3, 4], ok: false },
  { name: 'unclosed paren', expr: '(1 + 2 * 3 * 4', hand: [1, 2, 3, 4], ok: false },
  { name: 'extra closing paren', expr: '1 * 2 * 3 * 4)', hand: [1, 2, 3, 4], ok: false },
  {
    name: 'huge input > 200 chars',
    expr: `${'('.repeat(100)}1 * 2 * 3 * 4${')'.repeat(100)}`,
    hand: [1, 2, 3, 4],
    ok: false,
  },
];

describe('expression', () => {
  it.each(ANSWER_CASES)('$name', ({ expr, hand, ok }) => {
    const res = checkAnswer(expr, hand);
    expect(res.ok).toBe(ok);
  });

  it('rejects inputs over MAX_EXPRESSION_LENGTH in parse()', () => {
    const tooLong = '1+'.repeat(101) + '1';
    expect(tooLong.length).toBeGreaterThan(MAX_EXPRESSION_LENGTH);
    expect(() => parse(tooLong)).toThrow();
  });

  it('parses AST, extracts numbersUsed in order, and evaluates accurately', () => {
    const ast = parse('12 + (8 - 2) * 2');
    expect(numbersUsed(ast)).toEqual([12, 8, 2, 2]);
    expect(evaluate(ast).equals(24)).toBe(true);
  });
});

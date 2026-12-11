import { Fraction } from './fraction.js';

export const MAX_EXPRESSION_LENGTH = 200;

export type BinaryOp = '+' | '-' | '*' | '/';

export type ExprNode =
  | { kind: 'number'; value: number }
  | { kind: 'binary'; op: BinaryOp; left: ExprNode; right: ExprNode };

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'op'; op: BinaryOp }
  | { kind: 'lparen' }
  | { kind: 'rparen' };

function tokenize(text: string): Token[] {
  if (typeof text !== 'string') {
    throw new Error('Expression must be a string');
  }
  if (text.length > MAX_EXPRESSION_LENGTH) {
    throw new Error(`Expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH}`);
  }

  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if (ch >= '0' && ch <= '9') {
      let j = i + 1;
      while (j < text.length) {
        const nextCh = text[j] as string;
        if (nextCh < '0' || nextCh > '9') {
          break;
        }
        j++;
      }
      const value = Number(text.slice(i, j));
      if (!Number.isSafeInteger(value)) {
        throw new Error('Number out of safe integer range');
      }
      tokens.push({ kind: 'number', value });
      i = j;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ kind: 'op', op: ch });
      i++;
      continue;
    }
    if (ch === '×') {
      tokens.push({ kind: 'op', op: '*' });
      i++;
      continue;
    }
    if (ch === '÷') {
      tokens.push({ kind: 'op', op: '/' });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i++;
      continue;
    }
    throw new Error(`Unexpected character '${ch}' at index ${i}`);
  }
  return tokens;
}

/**
 * Parse an arithmetic expression supporting unsigned integer literals,
 * +, -, *, /, ×, ÷, parentheses, and whitespace.
 * Rejects unary minus, exponents, implicit multiplication, floats, and identifiers.
 */
export function parse(text: string): ExprNode {
  const tokens = tokenize(text);
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => {
    const tok = tokens[pos];
    if (!tok) {
      throw new Error('Unexpected end of expression');
    }
    pos++;
    return tok;
  };

  const parseExpr = (): ExprNode => {
    let left = parseTerm();
    while (true) {
      const tok = peek();
      if (tok?.kind === 'op' && (tok.op === '+' || tok.op === '-')) {
        consume();
        const right = parseTerm();
        left = { kind: 'binary', op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): ExprNode => {
    let left = parseFactor();
    while (true) {
      const tok = peek();
      if (tok?.kind === 'op' && (tok.op === '*' || tok.op === '/')) {
        consume();
        const right = parseFactor();
        left = { kind: 'binary', op: tok.op, left, right };
      } else {
        break;
      }
    }
    return left;
  };

  const parseFactor = (): ExprNode => {
    const tok = peek();
    if (!tok) {
      throw new Error('Unexpected end of expression');
    }
    if (tok.kind === 'number') {
      consume();
      return { kind: 'number', value: tok.value };
    }
    if (tok.kind === 'lparen') {
      consume();
      const inner = parseExpr();
      const close = peek();
      if (close?.kind !== 'rparen') {
        throw new Error("Expected ')'");
      }
      consume();
      return inner;
    }
    throw new Error(`Unexpected token '${tok.kind === 'op' ? tok.op : ')'}'`);
  };

  const ast = parseExpr();
  if (pos < tokens.length) {
    throw new Error('Unexpected trailing tokens in expression');
  }
  return ast;
}

/** Evaluate a parsed expression AST using exact rational arithmetic. */
export function evaluate(ast: ExprNode): Fraction {
  if (ast.kind === 'number') {
    return new Fraction(ast.value);
  }
  const left = evaluate(ast.left);
  const right = evaluate(ast.right);
  switch (ast.op) {
    case '+':
      return left.add(right);
    case '-':
      return left.sub(right);
    case '*':
      return left.mul(right);
    case '/':
      return left.div(right);
  }
}

/** Return the list of integer literals used in the AST in left-to-right order. */
export function numbersUsed(ast: ExprNode): number[] {
  const out: number[] = [];
  const visit = (node: ExprNode): void => {
    if (node.kind === 'number') {
      out.push(node.value);
      return;
    }
    visit(node.left);
    visit(node.right);
  };
  visit(ast);
  return out;
}

function sameMultiset(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const sortedA = [...a].sort((x, y) => x - y);
  const sortedB = [...b].sort((x, y) => x - y);
  for (let i = 0; i < sortedA.length; i++) {
    if (sortedA[i] !== sortedB[i]) {
      return false;
    }
  }
  return true;
}

/** Check whether text is a valid Challenge 24 expression for the given hand. */
export function checkAnswer(
  text: string,
  hand: readonly number[],
): { ok: true } | { ok: false; reason: string } {
  let ast: ExprNode;
  try {
    ast = parse(text);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }

  const used = numbersUsed(ast);
  if (!sameMultiset(used, hand)) {
    return { ok: false, reason: 'Expression must use each dealt number exactly once' };
  }

  let value: Fraction;
  try {
    value = evaluate(ast);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }

  if (!value.equals(24)) {
    return { ok: false, reason: `Expression evaluates to ${value.toString()}, expected 24` };
  }

  return { ok: true };
}

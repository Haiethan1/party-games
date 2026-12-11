export type BuilderOperator = '+' | '-' | '*' | '/' | '(' | ')';

export type BuilderToken =
  { kind: 'tile'; tileIndex: number; value: number } | { kind: 'op'; op: BuilderOperator };

export interface BuilderState {
  hand: readonly number[];
  tokens: readonly BuilderToken[];
  usedTileIndices: readonly number[];
}

export type BuilderAction =
  | { type: 'tapTile'; tileIndex: number }
  | { type: 'tapOperator'; op: BuilderOperator }
  | { type: 'backspace' }
  | { type: 'clear' }
  | { type: 'resetHand'; hand: readonly number[] };

/** Create initial expression builder state for a 4-number hand. */
export function createBuilderState(hand: readonly number[]): BuilderState {
  return {
    hand: [...hand],
    tokens: [],
    usedTileIndices: [],
  };
}

/** Pure reducer handling tile taps, operator taps, backspace, clear, and hand resets. */
export function builderReducer(state: BuilderState, action: BuilderAction): BuilderState {
  switch (action.type) {
    case 'tapTile': {
      const value = state.hand[action.tileIndex];
      if (value === undefined) {
        return state;
      }
      if (state.usedTileIndices.includes(action.tileIndex)) {
        return state;
      }
      return {
        hand: state.hand,
        tokens: [...state.tokens, { kind: 'tile', tileIndex: action.tileIndex, value }],
        usedTileIndices: [...state.usedTileIndices, action.tileIndex],
      };
    }

    case 'tapOperator': {
      return {
        hand: state.hand,
        tokens: [...state.tokens, { kind: 'op', op: action.op }],
        usedTileIndices: state.usedTileIndices,
      };
    }

    case 'backspace': {
      if (state.tokens.length === 0) {
        return state;
      }
      const removed = state.tokens[state.tokens.length - 1];
      const nextTokens = state.tokens.slice(0, -1);
      const nextUsed =
        removed?.kind === 'tile'
          ? state.usedTileIndices.filter((idx) => idx !== removed.tileIndex)
          : state.usedTileIndices;
      return {
        hand: state.hand,
        tokens: nextTokens,
        usedTileIndices: nextUsed,
      };
    }

    case 'clear': {
      if (state.tokens.length === 0 && state.usedTileIndices.length === 0) {
        return state;
      }
      return {
        hand: state.hand,
        tokens: [],
        usedTileIndices: [],
      };
    }

    case 'resetHand': {
      return createBuilderState(action.hand);
    }
  }
}

function needsSpaceBetween(prev: BuilderToken, next: BuilderToken): boolean {
  if (prev.kind === 'op' && prev.op === '(') {
    return false;
  }
  if (next.kind === 'op' && next.op === ')') {
    return false;
  }
  if (prev.kind === 'tile' && next.kind === 'tile') {
    return true;
  }
  if (prev.kind === 'op' && next.kind === 'op' && prev.op === ')' && next.op === '(') {
    return false;
  }
  return true;
}

function formatTokens(
  tokens: readonly BuilderToken[],
  opFormatter: (op: BuilderOperator) => string,
): string {
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const prev = i > 0 ? tokens[i - 1] : undefined;
    if (prev && needsSpaceBetween(prev, tok)) {
      out += ' ';
    }
    out += tok.kind === 'tile' ? String(tok.value) : opFormatter(tok.op);
  }
  return out;
}

const DISPLAY_OP: Record<BuilderOperator, string> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '÷',
  '(': '(',
  ')': ')',
};

/** Format builder tokens into an ASCII expression string using * and / for the server. */
export function buildServerExpression(tokens: readonly BuilderToken[]): string {
  return formatTokens(tokens, (op) => op);
}

/** Format builder tokens into a readable expression string showing × and ÷ for the UI. */
export function buildDisplayExpression(tokens: readonly BuilderToken[]): string {
  return formatTokens(tokens, (op) => DISPLAY_OP[op]);
}

/** Return true if a specific hand tile index has already been placed in the expression. */
export function isTileUsed(state: BuilderState, tileIndex: number): boolean {
  return state.usedTileIndices.includes(tileIndex);
}

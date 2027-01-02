export type BuilderOperator = '+' | '-' | '*' | '/' | '(' | ')';

export type BuilderToken =
  { kind: 'tile'; tileIndex: number; value: number } | { kind: 'op'; op: BuilderOperator };

export interface BuilderState {
  hand: readonly number[];
  tokens: readonly BuilderToken[];
  usedTileIndices: readonly number[];
  /** Partial multi-digit prefix typed via keyboard when no single-digit tile matches. */
  pending: string;
}

export type BuilderAction =
  | { type: 'tapTile'; tileIndex: number }
  | { type: 'tapOperator'; op: BuilderOperator }
  | { type: 'typeDigit'; digit: string }
  | { type: 'backspace' }
  | { type: 'clear' }
  | { type: 'resetHand'; hand: readonly number[] };

/** Create initial expression builder state for a 4-number hand. */
export function createBuilderState(hand: readonly number[]): BuilderState {
  return {
    hand: [...hand],
    tokens: [],
    usedTileIndices: [],
    pending: '',
  };
}

/** Pure reducer handling tile taps, operator taps, digit keys, backspace, clear, and hand resets. */
export function builderReducer(state: BuilderState, action: BuilderAction): BuilderState {
  switch (action.type) {
    case 'tapTile': {
      const value = state.hand[action.tileIndex];
      if (value === undefined || state.usedTileIndices.includes(action.tileIndex)) {
        return state.pending ? { ...state, pending: '' } : state;
      }
      return {
        hand: state.hand,
        tokens: [...state.tokens, { kind: 'tile', tileIndex: action.tileIndex, value }],
        usedTileIndices: [...state.usedTileIndices, action.tileIndex],
        pending: '',
      };
    }

    case 'tapOperator': {
      return {
        hand: state.hand,
        tokens: [...state.tokens, { kind: 'op', op: action.op }],
        usedTileIndices: state.usedTileIndices,
        pending: '',
      };
    }

    case 'typeDigit': {
      if (!/^[0-9]$/.test(action.digit)) {
        return state;
      }
      if (state.pending !== '') {
        const combined = state.pending + action.digit;
        const combinedNum = Number(combined);
        const matchIdx = state.hand.findIndex(
          (val, idx) => !state.usedTileIndices.includes(idx) && val === combinedNum,
        );
        if (matchIdx !== -1) {
          return {
            hand: state.hand,
            tokens: [
              ...state.tokens,
              { kind: 'tile', tileIndex: matchIdx, value: state.hand[matchIdx]! },
            ],
            usedTileIndices: [...state.usedTileIndices, matchIdx],
            pending: '',
          };
        }
        const hasLongerPrefix = state.hand.some(
          (val, idx) => !state.usedTileIndices.includes(idx) && String(val).startsWith(combined),
        );
        return hasLongerPrefix ? { ...state, pending: combined } : state;
      }

      const last = state.tokens[state.tokens.length - 1];
      if (last?.kind === 'tile') {
        const merged = Number(String(last.value) + action.digit);
        const swapIdx = state.hand.findIndex(
          (val, idx) =>
            (idx === last.tileIndex || !state.usedTileIndices.includes(idx)) && val === merged,
        );
        if (swapIdx !== -1) {
          const nextUsed =
            swapIdx === last.tileIndex
              ? state.usedTileIndices
              : [...state.usedTileIndices.filter((idx) => idx !== last.tileIndex), swapIdx];
          return {
            hand: state.hand,
            tokens: [
              ...state.tokens.slice(0, -1),
              { kind: 'tile', tileIndex: swapIdx, value: state.hand[swapIdx]! },
            ],
            usedTileIndices: nextUsed,
            pending: '',
          };
        }
      }

      const digitNum = Number(action.digit);
      const exactIdx = state.hand.findIndex(
        (val, idx) => !state.usedTileIndices.includes(idx) && val === digitNum,
      );
      if (exactIdx !== -1) {
        return {
          hand: state.hand,
          tokens: [
            ...state.tokens,
            { kind: 'tile', tileIndex: exactIdx, value: state.hand[exactIdx]! },
          ],
          usedTileIndices: [...state.usedTileIndices, exactIdx],
          pending: '',
        };
      }

      const hasPrefix = state.hand.some(
        (val, idx) => !state.usedTileIndices.includes(idx) && String(val).startsWith(action.digit),
      );
      if (hasPrefix) {
        return { ...state, pending: action.digit };
      }

      return state;
    }

    case 'backspace': {
      if (state.pending !== '') {
        return { ...state, pending: '' };
      }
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
        pending: '',
      };
    }

    case 'clear': {
      if (state.tokens.length === 0 && state.usedTileIndices.length === 0 && state.pending === '') {
        return state;
      }
      return {
        hand: state.hand,
        tokens: [],
        usedTileIndices: [],
        pending: '',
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

/** Format an ASCII server expression string with ×, ÷, and − for display and announcements. */
export function formatDisplayExpression(expression: string): string {
  return expression.replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−');
}

/** Return true if a specific hand tile index has already been placed in the expression. */
export function isTileUsed(state: BuilderState, tileIndex: number): boolean {
  return state.usedTileIndices.includes(tileIndex);
}

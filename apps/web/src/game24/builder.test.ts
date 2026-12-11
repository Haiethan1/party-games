import { checkAnswer } from '@party-games/challenge24';
import { describe, expect, it } from 'vitest';
import {
  buildDisplayExpression,
  buildServerExpression,
  builderReducer,
  createBuilderState,
  isTileUsed,
  type BuilderAction,
} from './builder.js';

function dispatchAll(hand: readonly number[], actions: readonly BuilderAction[]) {
  let state = createBuilderState(hand);
  for (const action of actions) {
    state = builderReducer(state, action);
  }
  return state;
}

describe('game24 expression builder reducer', () => {
  it('appends tapped tiles, marks them used once, and ignores duplicate or invalid indices', () => {
    let state = createBuilderState([3, 8, 8, 3]);

    state = builderReducer(state, { type: 'tapTile', tileIndex: 1 });
    expect(isTileUsed(state, 1)).toBe(true);
    expect(isTileUsed(state, 2)).toBe(false);
    expect(buildServerExpression(state.tokens)).toBe('8');

    // Duplicate tap on already-used tile 1 is a no-op
    const same = builderReducer(state, { type: 'tapTile', tileIndex: 1 });
    expect(same).toBe(state);

    // Out-of-bounds indices are ignored
    expect(builderReducer(state, { type: 'tapTile', tileIndex: -1 })).toBe(state);
    expect(builderReducer(state, { type: 'tapTile', tileIndex: 4 })).toBe(state);

    // Distinct tile index with identical numeric value (tileIndex 2, value 8) works independently
    state = builderReducer(state, { type: 'tapOperator', op: '+' });
    state = builderReducer(state, { type: 'tapTile', tileIndex: 2 });
    expect(isTileUsed(state, 2)).toBe(true);
    expect(buildServerExpression(state.tokens)).toBe('8 + 8');
  });

  it('builds server expressions with * and / while formatting display expressions with × and ÷', () => {
    const state = dispatchAll(
      [8, 3, 8, 3],
      [
        { type: 'tapTile', tileIndex: 0 },
        { type: 'tapOperator', op: '/' },
        { type: 'tapOperator', op: '(' },
        { type: 'tapTile', tileIndex: 1 },
        { type: 'tapOperator', op: '-' },
        { type: 'tapTile', tileIndex: 2 },
        { type: 'tapOperator', op: '/' },
        { type: 'tapTile', tileIndex: 3 },
        { type: 'tapOperator', op: ')' },
      ],
    );

    const serverExpr = buildServerExpression(state.tokens);
    const displayExpr = buildDisplayExpression(state.tokens);

    expect(serverExpr).toBe('8 / (3 - 8 / 3)');
    expect(displayExpr).toBe('8 ÷ (3 − 8 ÷ 3)');
    expect(checkAnswer(serverExpr, [8, 3, 8, 3])).toEqual({ ok: true });

    const mulState = dispatchAll(
      [6, 4, 1, 1],
      [
        { type: 'tapTile', tileIndex: 0 },
        { type: 'tapOperator', op: '*' },
        { type: 'tapTile', tileIndex: 1 },
        { type: 'tapOperator', op: '+' },
        { type: 'tapTile', tileIndex: 2 },
        { type: 'tapOperator', op: '-' },
        { type: 'tapTile', tileIndex: 3 },
      ],
    );
    expect(buildServerExpression(mulState.tokens)).toBe('6 * 4 + 1 - 1');
    expect(buildDisplayExpression(mulState.tokens)).toBe('6 × 4 + 1 − 1');
    expect(checkAnswer(buildServerExpression(mulState.tokens), [6, 4, 1, 1])).toEqual({ ok: true });
  });

  it('keeps consecutive tapped tiles space-separated rather than merging digits', () => {
    const state = dispatchAll(
      [6, 4, 2, 1],
      [
        { type: 'tapTile', tileIndex: 0 },
        { type: 'tapTile', tileIndex: 1 },
      ],
    );
    expect(buildServerExpression(state.tokens)).toBe('6 4');
    expect(buildDisplayExpression(state.tokens)).toBe('6 4');
  });

  it('backspace removes last token and frees a removed tile for reuse', () => {
    let state = dispatchAll(
      [2, 3, 4, 5],
      [
        { type: 'tapTile', tileIndex: 0 },
        { type: 'tapOperator', op: '+' },
        { type: 'tapTile', tileIndex: 1 },
      ],
    );
    expect(state.usedTileIndices).toEqual([0, 1]);

    // Backspace removes tile 1 and frees index 1
    state = builderReducer(state, { type: 'backspace' });
    expect(state.usedTileIndices).toEqual([0]);
    expect(isTileUsed(state, 1)).toBe(false);
    expect(buildServerExpression(state.tokens)).toBe('2 +');

    // Backspace removes operator '+'
    state = builderReducer(state, { type: 'backspace' });
    expect(state.usedTileIndices).toEqual([0]);
    expect(buildServerExpression(state.tokens)).toBe('2');

    // Can re-tap tile 1 after an operator
    state = builderReducer(state, { type: 'tapOperator', op: '*' });
    state = builderReducer(state, { type: 'tapTile', tileIndex: 1 });
    expect(isTileUsed(state, 1)).toBe(true);
    expect(buildServerExpression(state.tokens)).toBe('2 * 3');

    // Backspace on empty is a no-op
    const empty = createBuilderState([1, 2, 3, 4]);
    expect(builderReducer(empty, { type: 'backspace' })).toBe(empty);
  });

  it('clear and resetHand clear tokens and usedTileIndices', () => {
    let state = dispatchAll(
      [1, 2, 3, 4],
      [
        { type: 'tapTile', tileIndex: 0 },
        { type: 'tapOperator', op: '+' },
        { type: 'tapTile', tileIndex: 1 },
      ],
    );

    state = builderReducer(state, { type: 'clear' });
    expect(state.tokens).toEqual([]);
    expect(state.usedTileIndices).toEqual([]);
    expect(state.hand).toEqual([1, 2, 3, 4]);
    expect(buildServerExpression(state.tokens)).toBe('');

    // Clear on already empty returns same state reference
    expect(builderReducer(state, { type: 'clear' })).toBe(state);

    state = builderReducer(state, { type: 'tapTile', tileIndex: 2 });
    state = builderReducer(state, { type: 'resetHand', hand: [9, 8, 7, 6] });
    expect(state.hand).toEqual([9, 8, 7, 6]);
    expect(state.tokens).toEqual([]);
    expect(state.usedTileIndices).toEqual([]);
  });
});

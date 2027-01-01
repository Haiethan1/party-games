import { describe, expect, it } from 'vitest';
import { parseHandMotion } from './motion.js';

describe('parseHandMotion', () => {
  it('accepts slot numbers and returns a copy', () => {
    const raw = { count: 5, raised: [0, 4], move: { type: 'move', from: [1, 3], to: 3 } };
    const parsed = parseHandMotion(raw, 5);
    expect(parsed).toEqual(raw);
    expect(parsed?.raised).not.toBe(raw.raised);
    expect(parseHandMotion({ count: 5, raised: [], move: { type: 'sort' } }, 5)).toEqual({
      count: 5,
      raised: [],
      move: { type: 'sort' },
    });
  });

  it.each([
    null,
    [],
    { count: 4, raised: [] },
    { count: 5 },
    { count: 5, raised: [], cards: ['3S'] },
    { count: 5, raised: ['3S'] },
    { count: 5, raised: [5] },
    { count: 5, raised: [-1] },
    { count: 5, raised: [1.5] },
    { count: 5, raised: [2, 2] },
    { count: 5, raised: [3, 1] },
    { count: 5, raised: [0, 1, 2, 3, 4, 5] },
    { count: 5, raised: [], move: null },
    { count: 5, raised: [], move: { type: 'sort', by: 'suit' } },
    { count: 5, raised: [], move: { type: 'deal' } },
    { count: 5, raised: [], move: { type: 'move', from: [], to: 0 } },
    { count: 5, raised: [], move: { type: 'move', from: [0, 1], to: 4 } },
    { count: 5, raised: [], move: { type: 'move', from: [0], to: -1 } },
    { count: 5, raised: [], move: { type: 'move', from: [0], to: '1' } },
    { count: 5, raised: [], move: { type: 'move', from: [0], to: 1, card: '3S' } },
  ])('rejects %j', (raw) => {
    expect(parseHandMotion(raw, 5)).toBeNull();
  });
});

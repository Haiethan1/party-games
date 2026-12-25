import { describe, expect, it } from 'vitest';
import { challenge24 } from './challenge24.js';

describe('Challenge 24 room effects', () => {
  it('plays the win before the deal when the score and round advance together', () => {
    const previous = { wins: { p1: 0 }, round: 1, over: false } as never;
    const next = { wins: { p1: 1 }, round: 2, over: false } as never;
    expect(challenge24.room.update(previous, next, new Map([['p1', 'Alex']]), null).cues).toEqual([
      'win',
      'deal',
    ]);
  });
});

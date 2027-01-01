// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableBeginnerHintsIfUnset, getBeginnerHints } from './hints.js';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
it('enables hints only when no preference exists', () => {
  enableBeginnerHintsIfUnset();
  expect(getBeginnerHints()).toBe(true);
  localStorage.setItem('party-games-thirteen-beginner-hints', 'false');
  enableBeginnerHintsIfUnset();
  expect(getBeginnerHints()).toBe(false);
});
it('handles unavailable storage', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('unavailable');
  });
  expect(() => enableBeginnerHintsIfUnset()).not.toThrow();
});

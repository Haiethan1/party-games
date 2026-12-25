// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadTheme, saveTheme } from './settings.js';

describe('theme settings', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  it('defaults to dark for missing, invalid, malformed or inaccessible settings', () => {
    expect(loadTheme()).toBe('dark');
    for (const value of ['{}', '{', '{"theme":"system"}', 'null']) {
      localStorage.setItem('party-games:settings', value);
      expect(loadTheme()).toBe('dark');
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(loadTheme()).toBe('dark');
  });
  it('preserves other settings and tolerates failed writes', () => {
    localStorage.setItem('party-games:settings', '{"other":true}');
    saveTheme('warm');
    expect(JSON.parse(localStorage.getItem('party-games:settings')!)).toEqual({
      other: true,
      theme: 'warm',
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => saveTheme('light')).not.toThrow();
  });
});

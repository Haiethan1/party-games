// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadTheme, saveTheme, themes } from './settings.js';

describe('theme settings', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });
  it('defaults to warm-dark for missing, invalid, malformed or inaccessible settings', () => {
    expect(loadTheme()).toBe('warm-dark');
    for (const value of ['{}', '{', '{"theme":"system"}', 'null']) {
      localStorage.setItem('party-games:settings', value);
      expect(loadTheme()).toBe('warm-dark');
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(loadTheme()).toBe('warm-dark');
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

it('applies only known saved themes before the bundle runs', () => {
  const html = readFileSync('apps/web/index.html', 'utf8');
  const script = html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/)?.[1];
  expect(script).toBeTruthy();
  const allowed = script!.match(/\[([^\]]+)\]\.includes\(theme\)/)?.[1];
  expect(allowed?.match(/'[^']+'/g)?.map((item) => item.slice(1, -1))).toEqual([...themes]);
  for (const theme of [...themes, 'system']) {
    document.documentElement.removeAttribute('data-theme');
    localStorage.setItem('party-games:settings', JSON.stringify({ theme }));
    Function(script!)();
    expect(document.documentElement.dataset.theme).toBe(theme === 'system' ? 'warm-dark' : theme);
  }
  document.documentElement.removeAttribute('data-theme');
  localStorage.removeItem('party-games:settings');
  Function(script!)();
  expect(document.documentElement.dataset.theme).toBe('warm-dark');
  localStorage.setItem('party-games:settings', '{');
  expect(() => Function(script!)()).not.toThrow();
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(() => Function(script!)()).not.toThrow();
});

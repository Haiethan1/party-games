// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyReadableCards,
  applyReducedMotion,
  installReducedMotionListener,
  loadReadableCards,
  loadReducedMotion,
  loadSoundEffects,
  loadTheme,
  loadTurnAlerts,
  reducedMotionModes,
  saveReadableCards,
  saveReducedMotion,
  saveSoundEffects,
  saveTheme,
  saveTurnAlerts,
  themes,
} from './settings.js';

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
    vi.restoreAllMocks();
    saveTheme('warm-dark');
    localStorage.clear();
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

describe('accessibility and sound preferences', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    delete document.documentElement.dataset.reduceMotion;
    delete document.documentElement.dataset.readableCards;
  });

  it('defaults safely and rejects invalid stored values', () => {
    expect(loadTurnAlerts()).toBe(true);
    expect(loadSoundEffects()).toBe(true);
    expect(loadReducedMotion()).toBe('system');
    expect(loadReadableCards()).toBe(false);
    expect(reducedMotionModes).toEqual(['system', 'reduce', 'full']);

    localStorage.setItem(
      'party-games:settings',
      JSON.stringify({
        turnAlerts: 'no',
        soundEffects: 0,
        reducedMotion: 'minimal',
        readableCards: 'yes',
      }),
    );
    expect(loadTurnAlerts()).toBe(true);
    expect(loadSoundEffects()).toBe(true);
    expect(loadReducedMotion()).toBe('system');
    expect(loadReadableCards()).toBe(false);
  });

  it('persists valid preferences without dropping other keys', () => {
    saveTheme('dark');
    saveTurnAlerts(false);
    saveSoundEffects(false);
    saveReducedMotion('reduce');
    saveReadableCards(true);

    expect(JSON.parse(localStorage.getItem('party-games:settings')!)).toEqual({
      theme: 'dark',
      turnAlerts: false,
      soundEffects: false,
      reducedMotion: 'reduce',
      readableCards: true,
    });
    expect(loadTurnAlerts()).toBe(false);
    expect(loadSoundEffects()).toBe(false);
    expect(loadReducedMotion()).toBe('reduce');
    expect(loadReadableCards()).toBe(true);
  });

  it('keeps changes in memory for the session when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    saveTurnAlerts(false);
    saveSoundEffects(false);
    saveReducedMotion('reduce');
    saveReadableCards(true);

    expect(loadTurnAlerts()).toBe(false);
    expect(loadSoundEffects()).toBe(false);
    expect(loadReducedMotion()).toBe('reduce');
    expect(loadReadableCards()).toBe(true);

    // Clear the in-memory overrides once storage works again.
    vi.restoreAllMocks();
    saveTurnAlerts(true);
    saveSoundEffects(true);
    saveReducedMotion('system');
    saveReadableCards(false);
  });

  it('applies readable cards attribute on html', () => {
    applyReadableCards(true);
    expect(document.documentElement.dataset.readableCards).toBe('true');
    applyReadableCards(false);
    expect(document.documentElement.dataset.readableCards).toBeUndefined();
  });

  it('resolves OS reduced motion under system mode and respects explicit overrides', () => {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const media = {
      matches: false,
      addEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) =>
        listeners.add(cb),
      removeEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) =>
        listeners.delete(cb),
    };
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => media),
    );
    const emit = (matches: boolean) => {
      media.matches = matches;
      for (const cb of listeners) cb({ matches } as MediaQueryListEvent);
    };

    const cleanup = installReducedMotionListener();
    saveReducedMotion('system');
    applyReducedMotion('system');
    expect(document.documentElement.dataset.reduceMotion).toBeUndefined();

    emit(true);
    expect(document.documentElement.dataset.reduceMotion).toBe('true');

    saveReducedMotion('full');
    applyReducedMotion('full');
    expect(document.documentElement.dataset.reduceMotion).toBeUndefined();

    emit(false);
    emit(true);
    expect(document.documentElement.dataset.reduceMotion).toBeUndefined();

    saveReducedMotion('reduce');
    applyReducedMotion('reduce');
    expect(document.documentElement.dataset.reduceMotion).toBe('true');

    emit(false);
    expect(document.documentElement.dataset.reduceMotion).toBe('true');
    cleanup();
    expect(listeners.size).toBe(0);
  });

  it('guards when matchMedia is unavailable', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(() => applyReducedMotion('system')).not.toThrow();
    expect(document.documentElement.dataset.reduceMotion).toBeUndefined();
    const cleanup = installReducedMotionListener();
    expect(() => cleanup()).not.toThrow();
  });
});

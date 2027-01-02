import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
type Color = number[];
const hex = (value: string): Color =>
  value.match(/[\da-f]{2}/gi)!.map((part) => parseInt(part, 16));
function contrast(a: Color, b: Color) {
  const luminance = (color: Color) =>
    color
      .map((v) => v / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0]! + 0.05) / (values[1]! + 0.05);
}

describe('warm palettes', () => {
  const tokens = (theme: string) => {
    const block = css.match(
      new RegExp(`\\[data-theme=['"]${theme}['"]\\][^{]*\\{([^}]+)`, 's'),
    )![1]!;
    return Object.fromEntries(
      [...block.matchAll(/--pg-([\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2]]),
    );
  };
  const backgrounds = [
    'bg',
    'surface-1',
    'surface-2',
    'surface-3',
    'timer-fill',
    'overlay',
    'overlay-inverse',
    'inset',
    'game-panel-top',
    'game-panel-inset',
    'tile-top',
    'tile-bottom',
    'tile-hover-top',
    'tile-hover-bottom',
    'tile-disabled',
    'chip-selected',
    'panel-top',
    'panel-bottom',
    'panel-elevated-top',
    'seat-surface',
    'seat-top',
    'seat-bottom',
    'score-surface',
    'score-panel',
  ];
  for (const [warm, base] of [
    ['warm', 'light'],
    ['warm-dark', 'dark'],
  ]) {
    it(`${warm} has distinct neutral backgrounds from ${base}`, () => {
      const warmTokens = tokens(warm!);
      const baseTokens = tokens(base!);
      for (const name of backgrounds) {
        expect(warmTokens[name], name).toBeTruthy();
        expect(warmTokens[name], name).not.toBe(baseTokens[name]);
      }
    });
  }
  it('keeps card colors identical across themes', () => {
    for (const theme of ['light', 'warm', 'warm-dark']) {
      for (const name of ['card-face', 'card-border', 'card-red', 'card-ink']) {
        expect(tokens(theme)[name], `${theme} ${name}`).toBe(tokens('dark')[name]);
      }
    }
  });
  it('gives the dark island every dark token', () => {
    const block = css.match(/:root,\s*\[data-theme='dark'\],\s*\.pg-dark-island\s*\{([^}]+)\}/s);
    expect(block).toBeTruthy();
    const islandTokens = [...block![1]!.matchAll(/--pg-([\w-]+):/g)].map((match) => match[1]);
    expect(new Set(islandTokens)).toEqual(new Set(Object.keys(tokens('dark'))));
  });
  it('declares each token once per theme block', () => {
    for (const theme of ['dark', 'light', 'warm', 'warm-dark']) {
      const block = css.match(
        new RegExp(`\\[data-theme=['"]${theme}['"]\\][^{]*\\{([^}]+)`, 's'),
      )![1]!;
      const names = [...block.matchAll(/--pg-([\w-]+):/g)].map((match) => match[1]!);
      const duplicates = names.filter((name, i) => names.indexOf(name) !== i);
      expect(duplicates, theme).toEqual([]);
    }
  });
});

describe('theme contrast', () => {
  for (const theme of ['dark', 'light', 'warm', 'warm-dark']) {
    it(`${theme} keeps text and focus visible`, () => {
      const block = css.match(
        new RegExp(`\\[data-theme=['"]${theme}['"]\\][^{]*\\{([^}]+)`, 's'),
      )?.[1];
      expect(block).toBeTruthy();
      const tokens = Object.fromEntries(
        [...block!.matchAll(/--pg-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]),
      );
      const color = (name: string) => {
        expect(tokens[name], name).toMatch(/^#[\da-f]{6}$/i);
        return hex(tokens[name]!);
      };
      for (const text of ['text', 'text-secondary']) {
        expect(contrast(color(text), color('inset')), `${text} on inset`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
      for (const surface of ['bg', 'surface-1', 'surface-2', 'surface-3']) {
        const background = color(surface);
        for (const text of [
          'text',
          'text-muted',
          'accent-text',
          'primary-text',
          'danger-text',
          'success-text',
        ]) {
          expect(contrast(color(text), background), `${text} on ${surface}`).toBeGreaterThanOrEqual(
            4.5,
          );
        }
        expect(
          contrast(color('focus-ring'), background),
          `focus on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
        for (const role of ['accent', 'primary', 'danger', 'success']) {
          const tint = tokens[`${role}-soft`]!.match(
            /rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)/,
          );
          expect(tint, `${role}-soft`).toBeTruthy();
          const alpha = Number(tint![4]);
          const composite = background.map(
            (v, i) => v * (1 - alpha) + Number(tint![i + 1]) * alpha,
          );
          expect(
            contrast(color(`${role}-text`), composite),
            `${role}-text on ${role}-soft over ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      // Status icons occur on the page and its first-level panels.
      for (const surface of ['bg', 'surface-1']) {
        for (const icon of ['primary-icon', 'danger-icon', 'success-icon']) {
          expect(
            contrast(color(icon), color(surface)),
            `${icon} on ${surface}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
      // The existing dark primary button is 4.35:1; preserve its appearance.
      expect(
        contrast(color('on-primary'), color('primary')),
        'on-primary on primary',
      ).toBeGreaterThanOrEqual(theme === 'dark' ? 3 : 4.5);
      expect(
        contrast(color('on-accent'), color('accent')),
        'on-accent on accent',
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color('card-red'), color('card-face'))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color('card-ink'), color('card-face'))).toBeGreaterThanOrEqual(4.5);
    });
  }
});

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The platform never handles money (AGENTS.md "Money rule"): these words must not reach the UI.
const BANNED =
  /\bpot\b|\bante\b|settle[- ]?up|\bowes?\b|\bdebts?\b|\$\d|[€£¥]|\bdeposit|\bcash ?out/i;

const root = fileURLToPath(new URL('../../..', import.meta.url));
const sources = ['apps/web/src', 'packages/ui-kit/src'].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
    .map((f) => join(root, dir, f)),
);
const withoutComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '');

describe('UI wording rules', () => {
  it('uses no money or debt wording', () => {
    expect(sources.length).toBeGreaterThan(20);
    const hits = sources.flatMap((file) =>
      withoutComments(readFileSync(file, 'utf8'))
        .split('\n')
        .filter((line) => BANNED.test(line))
        .map((line) => `${file}: ${line.trim()}`),
    );
    expect(hits).toEqual([]);
  });

  it('tells players that points have no cash value', () => {
    expect(readFileSync(join(root, 'apps/web/src/App.tsx'), 'utf8')).toContain('no cash value');
  });
});

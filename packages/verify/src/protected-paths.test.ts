import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  main,
  matchProtected,
  parseCliArgs,
  USAGE,
  type ProtectedPathsDeps,
} from './protected-paths.js';

describe('matchProtected', () => {
  it('matches ** across nested directories', () => {
    const globs = ['.github/**', 'packages/platform/src/ledger/**'];
    const files = [
      '.github/CODEOWNERS',
      '.github/workflows/ci.yml',
      '.github/a/b/c.txt',
      'packages/platform/src/ledger/settle.ts',
      'packages/platform/src/ledger/nested/helper.ts',
    ];

    expect(matchProtected(files, globs)).toEqual(files);
  });

  it('does not cross directory boundaries with single *', () => {
    const globs = ['scripts/check-naming*', 'games/*/scenarios/**'];
    const files = [
      'scripts/check-naming.sh',
      'scripts/check-naming-extra.sh',
      'scripts/check-naming/nested.sh',
      'games/13/scenarios/basic.json',
      'games/24/scenarios/edge/cases.json',
      'games/scenarios/basic.json',
      'games/13/extra/scenarios/basic.json',
    ];

    expect(matchProtected(files, globs)).toEqual([
      'scripts/check-naming.sh',
      'scripts/check-naming-extra.sh',
      'games/13/scenarios/basic.json',
      'games/24/scenarios/edge/cases.json',
    ]);
  });

  it('handles ** in middle or start of glob and exact file matches', () => {
    const globs = ['REVIEW.md', 'packages/**/auth/*.ts', '**/secret.json'];
    const files = [
      'REVIEW.md',
      'docs/REVIEW.md',
      'packages/auth/index.ts',
      'packages/platform/src/auth/tokens.ts',
      'packages/platform/src/auth/nested/deep.ts',
      'secret.json',
      'config/nested/secret.json',
    ];

    expect(matchProtected(files, globs)).toEqual([
      'REVIEW.md',
      'packages/auth/index.ts',
      'packages/platform/src/auth/tokens.ts',
      'secret.json',
      'config/nested/secret.json',
    ]);
  });

  it('ignores blank lines, whitespace, and # comment lines', () => {
    const globs = [
      '# Protected files',
      '   # indented comment',
      '',
      '   ',
      '.claude/settings.json',
      '  packages/verify/src/analyze.ts  ',
    ];
    const files = [
      '# Protected files',
      '.claude/settings.json',
      'packages/verify/src/analyze.ts',
      'packages/verify/src/analyze.test.ts',
      '',
    ];

    expect(matchProtected(files, globs)).toEqual([
      '.claude/settings.json',
      'packages/verify/src/analyze.ts',
    ]);
  });

  it('returns empty array when no files match or globs are empty', () => {
    expect(matchProtected(['src/index.ts', 'README.md'], ['.github/**'])).toEqual([]);
    expect(matchProtected(['REVIEW.md'], ['# only a comment', ''])).toEqual([]);
  });
});

describe('parseCliArgs', () => {
  it('parses empty args and --label with a numeric PR number', () => {
    expect(parseCliArgs([])).toEqual({ ok: true, prNumber: undefined });
    expect(parseCliArgs(['--'])).toEqual({ ok: true, prNumber: undefined });
    expect(parseCliArgs(['--label', '42'])).toEqual({ ok: true, prNumber: '42' });
    expect(parseCliArgs(['--', '--label', '108'])).toEqual({ ok: true, prNumber: '108' });
  });

  it('rejects unknown flags, positional args, missing --label value, and non-numeric PR numbers', () => {
    expect(parseCliArgs(['--unknown']).ok).toBe(false);
    expect(parseCliArgs(['extra-positional']).ok).toBe(false);
    expect(parseCliArgs(['--label']).ok).toBe(false);
    expect(parseCliArgs(['--label', '']).ok).toBe(false);
    expect(parseCliArgs(['--label', 'abc']).ok).toBe(false);
  });
});

describe('main', () => {
  function makeDeps(overrides: Partial<ProtectedPathsDeps> = {}) {
    const logs: string[] = [];
    const errors: string[] = [];
    const labelAndComment = vi.fn();
    const deps: ProtectedPathsDeps = {
      readGlobs: () => ['.github/**'],
      readFiles: () => ['.github/CODEOWNERS', 'README.md'],
      labelAndComment,
      log: (line) => logs.push(line),
      error: (line) => errors.push(line),
      ...overrides,
    };
    return { deps, logs, errors, labelAndComment };
  }

  it('exits 2 with usage message on invalid CLI args without reading files', () => {
    const readFiles = vi.fn(() => []);
    const { deps, errors } = makeDeps({ readFiles });

    const code = main(['--bogus'], deps);

    expect(code).toBe(2);
    expect(readFiles).not.toHaveBeenCalled();
    expect(errors.some((line) => line.includes(USAGE))).toBe(true);
  });

  it('exits 0 when protected paths match and no --label is provided', () => {
    const { deps, logs, labelAndComment } = makeDeps();

    const code = main([], deps);

    expect(code).toBe(0);
    expect(logs).toEqual(['.github/CODEOWNERS']);
    expect(labelAndComment).not.toHaveBeenCalled();
  });

  it('exits 0 when no paths match even with --label', () => {
    const { deps, logs, labelAndComment } = makeDeps({
      readFiles: () => ['README.md'],
    });

    const code = main(['--label', '15'], deps);

    expect(code).toBe(0);
    expect(logs).toEqual([]);
    expect(labelAndComment).not.toHaveBeenCalled();
  });

  it('exits 0 when labeling and commenting succeed', () => {
    const { deps, labelAndComment } = makeDeps();

    const code = main(['--label', '15'], deps);

    expect(code).toBe(0);
    expect(labelAndComment).toHaveBeenCalledWith('15', ['.github/CODEOWNERS']);
  });

  it('exits 1 when labeling or commenting fails', () => {
    const { deps, errors } = makeDeps({
      labelAndComment: () => {
        throw new Error('gh failed');
      },
    });

    const code = main(['--label', '15'], deps);

    expect(code).toBe(1);
    expect(errors.some((line) => line.includes('PR #15') && line.includes('gh failed'))).toBe(true);
  });
});

describe('repo protected paths', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const lines = (file: string) =>
    readFileSync(root + file, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));
  const globs = lines('.github/protected-paths.txt');
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');

  it('has no glob that matches nothing', () => {
    expect(globs.filter((glob) => matchProtected(tracked, [glob]).length === 0)).toEqual([]);
  });

  it('is mirrored in CODEOWNERS', () => {
    const owned = lines('.github/CODEOWNERS').map((line) => line.split(/\s+/)[0]);
    expect(owned.filter((pattern) => pattern !== '*')).toEqual(globs);
  });

  it('covers the card-hiding code and the files that define the checks', () => {
    const files = [
      'packages/platform/src/rooms.ts',
      'apps/server/src/server.ts',
      'games/challenge24/src/plugin.ts',
      'games/thirteen/src/plugin.ts',
      'games/thirteen/src/scenarios.test.ts',
      'package.json',
      'apps/web/package.json',
      'pnpm-lock.yaml',
      'vitest.config.ts',
      'apps/web/playwright.config.ts',
      'eslint.config.js',
      'tsconfig.base.json',
      'apps/web/tsconfig.json',
      'packages/verify/src/verify-full.ts',
      'scripts/test-check-naming.sh',
      'AGENTS.md',
      'CLAUDE.md',
    ];
    expect(matchProtected(files, globs)).toEqual(files);
  });

});

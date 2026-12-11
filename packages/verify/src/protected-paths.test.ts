import { describe, expect, it } from 'vitest';
import { matchProtected } from './protected-paths.js';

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

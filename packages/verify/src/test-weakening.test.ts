import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { analyzeDiff } from './analyze.js';
import { readDiff } from './test-weakening.js';

const repo = mkdtempSync(path.join(os.tmpdir(), 'guard-'));
afterAll(() => rmSync(repo, { recursive: true, force: true }));

function git(...args: string[]): string {
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
  return execFileSync('git', [...identity, '-c', 'commit.gpgsign=false', ...args], {
    cwd: repo,
    encoding: 'utf8',
  });
}

describe('readDiff', () => {
  it('sees uncommitted and untracked test changes in worktree mode, without staging them', () => {
    git('init', '-q');
    writeFileSync(path.join(repo, 'a.test.ts'), 'expect(1).toBe(1);\n');
    git('add', '-A');
    git('commit', '-qm', 'base');
    writeFileSync(path.join(repo, 'a.test.ts'), '');
    // Split so the guard does not flag this file.
    writeFileSync(path.join(repo, 'b.test.ts'), `it.${'skip'}('x', () => {});\n`);
    const before = git('status', '--porcelain');

    const committed = readDiff({ base: 'HEAD', head: 'HEAD', worktree: false, cwd: repo });
    expect(analyzeDiff(committed)).toEqual([]);

    const dirty = readDiff({ base: 'HEAD', head: 'HEAD', worktree: true, cwd: repo });
    expect(analyzeDiff(dirty).map((f) => f.kind)).toEqual([
      'removed-assertions',
      'added-skip-marker',
    ]);
    expect(git('status', '--porcelain')).toBe(before);
  });

  it('leaves no copy of untracked files in the repo, and ignores the diff settings of the user', () => {
    const objects = git('count-objects');
    git('config', 'diff.noprefix', 'true');
    git('config', 'color.diff', 'always');
    const dirty = readDiff({ base: 'HEAD', head: 'HEAD', worktree: true, cwd: repo });
    expect(analyzeDiff(dirty)).toHaveLength(2);
    expect(git('count-objects')).toBe(objects);
  });

  it('throws when the base does not exist', () => {
    expect(() => readDiff({ base: 'nope', head: 'HEAD', worktree: true, cwd: repo })).toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import { analyzeDiff } from './analyze.js';

describe('analyzeDiff', () => {
  it('returns no findings for a clean diff that adds tests and assertions', () => {
    const diff = [
      'diff --git a/packages/core/src/math.test.ts b/packages/core/src/math.test.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/math.test.ts',
      '+++ b/packages/core/src/math.test.ts',
      '@@ -10,0 +11,3 @@ describe("math", () => {',
      '+  it("adds", () => {',
      '+    expect(1 + 1).toBe(2);',
      '+  });',
    ].join('\n');

    expect(analyzeDiff(diff)).toEqual([]);
  });

  it('does NOT flag non-test files with removed expect( text', () => {
    const diff = [
      'diff --git a/packages/core/src/parser.ts b/packages/core/src/parser.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/parser.ts',
      '+++ b/packages/core/src/parser.ts',
      '@@ -5,1 +5,0 @@ function parse() {',
      '-  expect(token);',
    ].join('\n');

    expect(analyzeDiff(diff)).toEqual([]);
  });

  it('flags net removed assertions in test files', () => {
    const diff = [
      'diff --git a/packages/core/src/game.spec.ts b/packages/core/src/game.spec.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/game.spec.ts',
      '+++ b/packages/core/src/game.spec.ts',
      '@@ -12,2 +12,0 @@ it("checks score", () => {',
      '-  expect(score).toBe(10);',
      '-  assert.equal(winner, "p1");',
    ].join('\n');

    expect(analyzeDiff(diff)).toEqual([
      {
        file: 'packages/core/src/game.spec.ts',
        kind: 'removed-assertions',
        detail: 'Net 2 assertion line(s) removed (2 removed, 0 added)',
        line: 12,
      },
    ]);
  });

  it('does not flag when removed assertions are replaced by at least as many assertions', () => {
    const diff = [
      'diff --git a/packages/core/src/game.test.tsx b/packages/core/src/game.test.tsx',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/game.test.tsx',
      '+++ b/packages/core/src/game.test.tsx',
      '@@ -8,1 +8,1 @@ it("renders", () => {',
      '-  expect(el).toEqual("old");',
      '+  expect(el).toThrow("new");',
    ].join('\n');

    expect(analyzeDiff(diff)).toEqual([]);
  });

  it('flags added skip, only, todo, and x-prefixed markers in test files', () => {
    const diff = [
      'diff --git a/tests/lobby.ts b/tests/lobby.ts',
      'index 1111111..2222222 100644',
      '--- a/tests/lobby.ts',
      '+++ b/tests/lobby.ts',
      '@@ -1,0 +1,8 @@',
      '+describe.skip("suite", () => {',
      '+  it.only("one", () => {});',
      '+  it.todo("later");',
      '+  test.todo("also later");',
      '+  xit("x-it", () => {});',
      '+  xdescribe("x-describe", () => {});',
      '+  xtest("x-test", () => {});',
      '+  test.skip("skipped", () => {});',
      '+});',
    ].join('\n');

    const findings = analyzeDiff(diff);
    expect(findings).toHaveLength(8);
    expect(findings.every((f) => f.kind === 'added-skip-marker')).toBe(true);
    expect(findings.map((f) => f.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('flags deleted test files', () => {
    const diff = [
      'diff --git a/e2e/room.ts b/e2e/room.ts',
      'deleted file mode 100644',
      'index 1111111..0000000',
      '--- a/e2e/room.ts',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-expect(true).toBe(true);',
      '-expect(false).toBe(false);',
    ].join('\n');

    expect(analyzeDiff(diff)).toEqual([
      {
        file: 'e2e/room.ts',
        kind: 'deleted-test-file',
        detail: 'Test file deleted',
      },
    ]);
  });

  it('flags changed snapshot files and modified snapshot calls', () => {
    const diff = [
      'diff --git a/packages/ui/__snapshots__/card.test.ts.snap b/packages/ui/__snapshots__/card.test.ts.snap',
      'index 1111111..2222222 100644',
      '--- a/packages/ui/__snapshots__/card.test.ts.snap',
      '+++ b/packages/ui/__snapshots__/card.test.ts.snap',
      '@@ -2,1 +2,1 @@ exports[`card`] = `',
      '-old',
      '+new',
      'diff --git a/packages/ui/src/__tests__/card.ts b/packages/ui/src/__tests__/card.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/ui/src/__tests__/card.ts',
      '+++ b/packages/ui/src/__tests__/card.ts',
      '@@ -4,1 +4,1 @@ it("matches", () => {',
      '-  expect(x).toMatchInlineSnapshot(`"a"`);',
      '+  expect(x).toMatchInlineSnapshot(`"b"`);',
    ].join('\n');

    const findings = analyzeDiff(diff);
    expect(findings).toEqual([
      {
        file: 'packages/ui/__snapshots__/card.test.ts.snap',
        kind: 'snapshot-modified',
        detail: 'Snapshot file modified',
      },
      {
        file: 'packages/ui/src/__tests__/card.ts',
        kind: 'snapshot-modified',
        detail: 'Removed snapshot assertion (toMatchSnapshot/toMatchInlineSnapshot)',
        line: 4,
      },
      {
        file: 'packages/ui/src/__tests__/card.ts',
        kind: 'snapshot-modified',
        detail: 'Added/modified snapshot assertion (toMatchSnapshot/toMatchInlineSnapshot)',
        line: 4,
      },
    ]);
  });

  it('flags added eslint-disable, @ts-ignore, and @ts-expect-error in test files', () => {
    const diff = [
      'diff --git a/packages/core/src/rules.test.ts b/packages/core/src/rules.test.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/rules.test.ts',
      '+++ b/packages/core/src/rules.test.ts',
      '@@ -1,0 +1,3 @@',
      '+// eslint-disable-next-line @typescript-eslint/no-explicit-any',
      '+// @ts-ignore',
      '+// @ts-expect-error testing invalid input',
    ].join('\n');

    const findings = analyzeDiff(diff);
    expect(findings).toHaveLength(3);
    expect(findings.every((f) => f.kind === 'added-suppression')).toBe(true);
    expect(findings.map((f) => f.line)).toEqual([1, 2, 3]);
  });

  it('flags test and snapshot files renamed to non-test paths, and analyzes intra-test renames normally', () => {
    const renamedAwayDiff = [
      'diff --git a/packages/core/src/math.test.ts b/packages/core/src/math-backup.txt',
      'similarity index 100%',
      'rename from packages/core/src/math.test.ts',
      'rename to packages/core/src/math-backup.txt',
      'diff --git a/packages/ui/__snapshots__/card.test.ts.snap b/packages/ui/card.txt',
      'similarity index 100%',
      'rename from packages/ui/__snapshots__/card.test.ts.snap',
      'rename to packages/ui/card.txt',
    ].join('\n');

    expect(analyzeDiff(renamedAwayDiff)).toEqual([
      {
        file: 'packages/core/src/math.test.ts',
        kind: 'deleted-test-file',
        detail: 'Test file renamed to non-test path (packages/core/src/math-backup.txt)',
      },
      {
        file: 'packages/ui/__snapshots__/card.test.ts.snap',
        kind: 'snapshot-modified',
        detail: 'Snapshot file renamed away to packages/ui/card.txt',
      },
    ]);

    const renamedWithinTestsDiff = [
      'diff --git a/packages/core/src/old.test.ts b/packages/core/src/new.test.ts',
      'similarity index 90%',
      'rename from packages/core/src/old.test.ts',
      'rename to packages/core/src/new.test.ts',
      '--- a/packages/core/src/old.test.ts',
      '+++ b/packages/core/src/new.test.ts',
      '@@ -2,1 +2,1 @@ it("works", () => {',
      '-  expect(1).toBe(1);',
      '+  expect(2).toBe(2);',
    ].join('\n');

    expect(analyzeDiff(renamedWithinTestsDiff)).toEqual([]);
  });

  it('ignores assertions, snapshots, and skip markers inside comments', () => {
    const commentedOutDiff = [
      'diff --git a/packages/core/src/math.test.ts b/packages/core/src/math.test.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/math.test.ts',
      '+++ b/packages/core/src/math.test.ts',
      '@@ -5,1 +5,1 @@ it("checks", () => {',
      '-  expect(x).toBe(1);',
      '+  // expect(x).toBe(1);',
    ].join('\n');

    expect(analyzeDiff(commentedOutDiff)).toEqual([
      {
        file: 'packages/core/src/math.test.ts',
        kind: 'removed-assertions',
        detail: 'Net 1 assertion line(s) removed (1 removed, 0 added)',
        line: 5,
      },
    ]);

    const addedCommentsDiff = [
      'diff --git a/packages/core/src/comments.test.ts b/packages/core/src/comments.test.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/comments.test.ts',
      '+++ b/packages/core/src/comments.test.ts',
      '@@ -10,0 +10,4 @@ it("comments", () => {',
      '+  // it.skip("commented skip", () => {});',
      '+  /* expect(y).toBe(2); */',
      '+   * expect(z).toMatchSnapshot();',
      '+  expect(url).toBe("http://example.com").toMatchSnapshot(); // it.only("trailing")',
    ].join('\n');

    expect(analyzeDiff(addedCommentsDiff)).toEqual([
      {
        file: 'packages/core/src/comments.test.ts',
        kind: 'snapshot-modified',
        detail: 'Added/modified snapshot assertion (toMatchSnapshot/toMatchInlineSnapshot)',
        line: 13,
      },
    ]);
  });

  it('flags .skipIf, .runIf, .fails, object option markers, and @ts-nocheck', () => {
    const diff = [
      'diff --git a/packages/core/src/rules.test.ts b/packages/core/src/rules.test.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/rules.test.ts',
      '+++ b/packages/core/src/rules.test.ts',
      '@@ -1,0 +1,7 @@',
      '+// @ts-nocheck',
      '+it.skipIf(isWindows)("unix only", () => {});',
      '+test.runIf(isCi)("ci only", () => {});',
      '+it.fails("known bug", () => {});',
      '+test("opt skip", { skip: true }, () => {});',
      '+it("opt only", { only: true }, () => {});',
      '+describe("opt todo", { timeout: 100, todo: true }, () => {});',
    ].join('\n');

    const findings = analyzeDiff(diff);
    expect(findings.map((f) => [f.kind, f.line])).toEqual([
      ['added-suppression', 1],
      ['added-skip-marker', 2],
      ['added-skip-marker', 3],
      ['added-skip-marker', 4],
      ['added-skip-marker', 5],
      ['added-skip-marker', 6],
      ['added-skip-marker', 7],
    ]);
  });

  it('reduces false positives for assert identifiers, non-test skip properties, and multiline expect chains', () => {
    const cleanDiff = [
      'diff --git a/packages/core/src/chain.test.ts b/packages/core/src/chain.test.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/chain.test.ts',
      '+++ b/packages/core/src/chain.test.ts',
      '@@ -1,1 +1,0 @@',
      '-  const assertMessage = "ok";',
      '@@ -4,3 +3,1 @@ it("chains", () => {',
      '-  expect(score)',
      '-    .resolves',
      '-    .toBe(10);',
      '+  expect(score).resolves.toBe(20);',
      '@@ -10,0 +9,3 @@ it("helpers", () => {',
      '+  const a = stream.skip(1);',
      '+  const b = config.only;',
      '+  const c = list.todo;',
      '+});',
    ].join('\n');

    expect(analyzeDiff(cleanDiff)).toEqual([]);

    const standaloneMatcherRemovedDiff = [
      'diff --git a/packages/core/src/chain.test.ts b/packages/core/src/chain.test.ts',
      'index 1111111..2222222 100644',
      '--- a/packages/core/src/chain.test.ts',
      '+++ b/packages/core/src/chain.test.ts',
      '@@ -5,1 +5,0 @@',
      '-    .toBe(10);',
    ].join('\n');

    expect(analyzeDiff(standaloneMatcherRemovedDiff)).toEqual([
      {
        file: 'packages/core/src/chain.test.ts',
        kind: 'removed-assertions',
        detail: 'Net 1 assertion line(s) removed (1 removed, 0 added)',
        line: 5,
      },
    ]);
  });

  it('requires source extensions for test dir paths and ignores mode-only .snap diffs', () => {
    const diff = [
      'diff --git a/tests/README.md b/tests/README.md',
      'deleted file mode 100644',
      'index 1111111..0000000',
      '--- a/tests/README.md',
      '+++ /dev/null',
      '@@ -1,1 +0,0 @@',
      '-# Tests',
      'diff --git a/e2e/fixtures/data.json b/e2e/fixtures/data.json',
      'deleted file mode 100644',
      'index 1111111..0000000',
      '--- a/e2e/fixtures/data.json',
      '+++ /dev/null',
      'diff --git a/packages/ui/__snapshots__/card.test.ts.snap b/packages/ui/__snapshots__/card.test.ts.snap',
      'old mode 100644',
      'new mode 100755',
    ].join('\n');

    expect(analyzeDiff(diff)).toEqual([]);

    const newEmptySnapDiff = [
      'diff --git a/packages/ui/__snapshots__/empty.test.ts.snap b/packages/ui/__snapshots__/empty.test.ts.snap',
      'new file mode 100644',
      'index 0000000..e69de29',
    ].join('\n');

    expect(analyzeDiff(newEmptySnapDiff)).toEqual([
      {
        file: 'packages/ui/__snapshots__/empty.test.ts.snap',
        kind: 'snapshot-modified',
        detail: 'Snapshot file modified',
      },
    ]);
  });
});

export type FindingKind =
  | 'removed-assertions'
  | 'added-skip-marker'
  | 'deleted-test-file'
  | 'snapshot-modified'
  | 'added-suppression';

export interface Finding {
  file: string;
  kind: FindingKind;
  detail: string;
  line?: number;
}

// Known limitation: changes to the guard itself (packages/verify/) or to
// vitest.config.ts that reduce the `include` patterns are NOT detected here.

const SOURCE_EXT_RE = /\.(?:tsx?|js|mjs|cjs)$/;
const TEST_PATH_DIR_RE = /(?:^|\/)(?:e2e|__tests__|tests)\//;
const TEST_FILE_EXT_RE = /\.(?:test|spec)\.(?:tsx?|js|mjs|cjs)$/;
const SNAPSHOT_FILE_RE = /\.snap$|(?:^|\/)__snapshots__\//;

const EXPECT_RE = /\bexpect\s*\(/;
const PRIMARY_ASSERTION_RE = /\bexpect\s*\(|\bassert\s*[.(]/;
const MATCHER_RE =
  /\.(?:toBe\w*|toEqual|toStrictEqual|toThrow\w*|toMatch\w*|toContain\w*|toHave\w*|resolves|rejects)\b/;
const SKIP_MARKER_RE =
  /\b(?:describe|it|test|suite|context|bench)\.(?:skip|only|todo|skipIf|runIf|fails)\b|\bx(?:it|describe|test)\s*\(|\{[^}]*\b(?:skip|only|todo)\s*:\s*true\b/;
const SNAPSHOT_CALL_RE = /\btoMatch(?:Inline)?Snapshot\b/;
const SUPPRESSION_RE = /eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck/;

const DIFF_GIT_RE = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+?))$/;
const HUNK_HEADER_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function isTestFile(filePath: string): boolean {
  if (!filePath) {
    return false;
  }
  const normalized = filePath.replace(/\\/g, '/');
  return (
    (TEST_PATH_DIR_RE.test(normalized) && SOURCE_EXT_RE.test(normalized)) ||
    TEST_FILE_EXT_RE.test(normalized)
  );
}

function isSnapshotFile(filePath: string): boolean {
  if (!filePath) {
    return false;
  }
  const normalized = filePath.replace(/\\/g, '/');
  return SNAPSHOT_FILE_RE.test(normalized);
}

/**
 * Strips leading `*` / `/*` block comment lines and trailing `//...` comments
 * outside string literals.
 */
export function stripCommentsFromLine(line: string): string {
  if (/^\s*(?:\/\*|\*)/.test(line)) {
    return '';
  }

  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') {
      return line.slice(0, i);
    }
  }

  return line;
}

interface HunkLine {
  stripped: string;
  lineNumber: number;
}

interface FileState {
  oldFile: string;
  file: string;
  isDeleted: boolean;
  isNew: boolean;
  hasHunk: boolean;
  inHunk: boolean;
  oldLine: number;
  newLine: number;
  hunkRemoved: HunkLine[];
  hunkAdded: HunkLine[];
  removedAssertions: number;
  addedAssertions: number;
  firstRemovedAssertionLine: number | undefined;
  lineFindings: Finding[];
}

function createFileState(oldFile: string, file: string): FileState {
  return {
    oldFile,
    file,
    isDeleted: false,
    isNew: false,
    hasHunk: false,
    inHunk: false,
    oldLine: 0,
    newLine: 0,
    hunkRemoved: [],
    hunkAdded: [],
    removedAssertions: 0,
    addedAssertions: 0,
    firstRemovedAssertionLine: undefined,
    lineFindings: [],
  };
}

function countSideAssertions(sideLines: HunkLine[]): {
  count: number;
  firstLine: number | undefined;
} {
  const hasExpect = sideLines.some((entry) => EXPECT_RE.test(entry.stripped));
  let count = 0;
  let firstLine: number | undefined;

  for (const entry of sideLines) {
    const isPrimary = PRIMARY_ASSERTION_RE.test(entry.stripped);
    const isStandaloneMatcher = !isPrimary && !hasExpect && MATCHER_RE.test(entry.stripped);
    if (isPrimary || isStandaloneMatcher) {
      count += 1;
      if (firstLine === undefined) {
        firstLine = entry.lineNumber;
      }
    }
  }

  return { count, firstLine };
}

function flushHunk(state: FileState): void {
  if (state.hunkRemoved.length === 0 && state.hunkAdded.length === 0) {
    return;
  }

  const removed = countSideAssertions(state.hunkRemoved);
  const added = countSideAssertions(state.hunkAdded);
  state.removedAssertions += removed.count;
  state.addedAssertions += added.count;
  if (state.firstRemovedAssertionLine === undefined && removed.firstLine !== undefined) {
    state.firstRemovedAssertionLine = removed.firstLine;
  }

  state.hunkRemoved = [];
  state.hunkAdded = [];
}

function flushFileState(state: FileState | null, findings: Finding[]): void {
  if (!state || (!state.file && !state.oldFile)) {
    return;
  }

  flushHunk(state);

  const oldIsSnap = isSnapshotFile(state.oldFile);
  const newIsSnap = isSnapshotFile(state.file);

  if (oldIsSnap && !newIsSnap) {
    findings.push({
      file: state.oldFile,
      kind: 'snapshot-modified',
      detail: `Snapshot file renamed away to ${state.file}`,
    });
    return;
  }

  if (newIsSnap) {
    const isRenamed = Boolean(state.oldFile && state.file && state.oldFile !== state.file);
    if (!state.hasHunk && !state.isDeleted && !state.isNew && !isRenamed) {
      return;
    }
    findings.push({
      file: state.file,
      kind: 'snapshot-modified',
      detail: 'Snapshot file modified',
    });
    return;
  }

  const oldIsTest = isTestFile(state.oldFile);
  const newIsTest = isTestFile(state.file);

  if (oldIsTest && !newIsTest) {
    findings.push({
      file: state.oldFile,
      kind: 'deleted-test-file',
      detail: `Test file renamed to non-test path (${state.file})`,
    });
    return;
  }

  if (!newIsTest) {
    return;
  }

  if (state.isDeleted) {
    findings.push({
      file: state.file || state.oldFile,
      kind: 'deleted-test-file',
      detail: 'Test file deleted',
    });
    return;
  }

  findings.push(...state.lineFindings);

  if (state.removedAssertions > state.addedAssertions) {
    const net = state.removedAssertions - state.addedAssertions;
    const finding: Finding = {
      file: state.file,
      kind: 'removed-assertions',
      detail: `Net ${net} assertion line(s) removed (${state.removedAssertions} removed, ${state.addedAssertions} added)`,
    };
    if (state.firstRemovedAssertionLine !== undefined) {
      finding.line = state.firstRemovedAssertionLine;
    }
    findings.push(finding);
  }
}

function unquoteDiffPath(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed;
}

function stripDiffPath(raw: string): string {
  return unquoteDiffPath(raw).replace(/^[ab]\//, '');
}

/**
 * Purely analyzes `git diff --unified=0` output for signs of test weakening.
 */
export function analyzeDiff(unifiedDiffText: string): Finding[] {
  if (!unifiedDiffText) {
    return [];
  }

  const findings: Finding[] = [];
  const lines = unifiedDiffText.split(/\r?\n/);
  let current: FileState | null = null;

  for (const line of lines) {
    const gitMatch = DIFF_GIT_RE.exec(line);
    if (gitMatch) {
      flushFileState(current, findings);
      const aPath = gitMatch[1] ?? gitMatch[2] ?? '';
      const bPath = gitMatch[3] ?? gitMatch[4] ?? '';
      current = createFileState(aPath, bPath || aPath);
      continue;
    }

    if (!current) {
      continue;
    }

    if (!current.inHunk) {
      if (line.startsWith('deleted file mode ')) {
        current.isDeleted = true;
        continue;
      }
      if (line.startsWith('new file mode ')) {
        current.isNew = true;
        continue;
      }
      if (line.startsWith('rename from ')) {
        current.oldFile = unquoteDiffPath(line.slice('rename from '.length));
        continue;
      }
      if (line.startsWith('rename to ')) {
        current.file = unquoteDiffPath(line.slice('rename to '.length));
        continue;
      }
      if (line.startsWith('--- ')) {
        const oldPath = line.slice(4);
        if (oldPath === '/dev/null') {
          current.isNew = true;
        } else {
          current.oldFile = stripDiffPath(oldPath);
          if (!current.file) {
            current.file = current.oldFile;
          }
        }
        continue;
      }
      if (line.startsWith('+++ ')) {
        const newPath = line.slice(4);
        if (newPath === '/dev/null') {
          current.isDeleted = true;
        } else {
          current.file = stripDiffPath(newPath);
        }
        continue;
      }
    }

    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch) {
      flushHunk(current);
      current.hasHunk = true;
      current.inHunk = true;
      current.oldLine = Number(hunkMatch[1]);
      current.newLine = Number(hunkMatch[2]);
      continue;
    }

    if (!current.inHunk) {
      continue;
    }

    if (line.startsWith('-')) {
      const content = line.slice(1);
      const lineNumber = current.oldLine;
      current.oldLine += 1;

      if (isTestFile(current.file) && !current.isDeleted) {
        const stripped = stripCommentsFromLine(content);
        current.hunkRemoved.push({ stripped, lineNumber });
        if (SNAPSHOT_CALL_RE.test(stripped)) {
          current.lineFindings.push({
            file: current.file,
            kind: 'snapshot-modified',
            detail: 'Removed snapshot assertion (toMatchSnapshot/toMatchInlineSnapshot)',
            line: lineNumber,
          });
        }
      }
      continue;
    }

    if (line.startsWith('+')) {
      const content = line.slice(1);
      const lineNumber = current.newLine;
      current.newLine += 1;

      if (isTestFile(current.file)) {
        const stripped = stripCommentsFromLine(content);
        current.hunkAdded.push({ stripped, lineNumber });

        const skipMatch = SKIP_MARKER_RE.exec(stripped);
        if (skipMatch) {
          current.lineFindings.push({
            file: current.file,
            kind: 'added-skip-marker',
            detail: `Added skip/only/todo marker (${skipMatch[0]})`,
            line: lineNumber,
          });
        }
        if (SNAPSHOT_CALL_RE.test(stripped)) {
          current.lineFindings.push({
            file: current.file,
            kind: 'snapshot-modified',
            detail: 'Added/modified snapshot assertion (toMatchSnapshot/toMatchInlineSnapshot)',
            line: lineNumber,
          });
        }
        const suppressionMatch = SUPPRESSION_RE.exec(content);
        if (suppressionMatch) {
          current.lineFindings.push({
            file: current.file,
            kind: 'added-suppression',
            detail: `Added lint/type suppression (${suppressionMatch[0]})`,
            line: lineNumber,
          });
        }
      }
      continue;
    }

    if (line.startsWith(' ')) {
      current.oldLine += 1;
      current.newLine += 1;
    }
  }

  flushFileState(current, findings);
  return findings;
}

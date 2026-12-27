import { spawnSync } from 'node:child_process';

const EXEMPT_PREFIXES = ['docs/', '.github/ISSUE_TEMPLATE/'];
const DEFAULT_SPAWN_TIMEOUT_MS = 10_000;

function normalizeStatusPath(rawPath) {
  const trimmed = rawPath.trim();
  const unquoted =
    trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed;
  return unquoted.replace(/\\/g, '/');
}

function isExemptPath(filePath) {
  if (!filePath) {
    return true;
  }
  if (filePath.endsWith('.md')) {
    return true;
  }
  if (filePath === '.github/ISSUE_TEMPLATE') {
    return true;
  }
  return EXEMPT_PREFIXES.some((prefix) => filePath.startsWith(prefix));
}

/**
 * Returns true if any path in a name list (array or newline-separated string)
 * falls outside *.md, docs/, and .github/ISSUE_TEMPLATE/.
 */
export function shouldVerifyPaths(paths) {
  const entries = Array.isArray(paths)
    ? paths
    : typeof paths === 'string'
      ? paths.split(/\r?\n/)
      : [];

  for (const entry of entries) {
    if (typeof entry !== 'string' || !entry.trim()) {
      continue;
    }
    const normalized = normalizeStatusPath(entry);
    if (!isExemptPath(normalized)) {
      return true;
    }
  }

  return false;
}

/**
 * Returns true if `git status --porcelain` output includes any changed or
 * untracked file outside *.md, docs/, and .github/ISSUE_TEMPLATE/.
 */
export function shouldVerify(porcelainText) {
  if (!porcelainText || !porcelainText.trim()) {
    return false;
  }

  const paths = [];
  const lines = porcelainText.split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    const rawEntry = line.length > 3 ? line.slice(3) : line;
    for (const part of rawEntry.split(' -> ')) {
      paths.push(part);
    }
  }

  return shouldVerifyPaths(paths);
}

function extractTextContent(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    const chunks = [];
    for (const item of content) {
      if (typeof item === 'string') {
        chunks.push(item);
      } else if (
        item &&
        typeof item === 'object' &&
        item.type === 'text' &&
        typeof item.text === 'string'
      ) {
        chunks.push(item.text);
      }
    }
    return chunks.join('\n');
  }
  return '';
}

/**
 * Finds the last assistant entry with non-empty text in a JSONL transcript.
 */
export function lastAssistantText(jsonlText) {
  if (!jsonlText) {
    return '';
  }

  const lines = jsonlText.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim();
    if (!line) {
      continue;
    }
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object') {
      continue;
    }
    const isAssistant =
      (obj.source === 'MODEL' && obj.type === 'PLANNER_RESPONSE') || // Antigravity
      obj.role === 'assistant' ||
      obj.type === 'assistant' ||
      (obj.message && typeof obj.message === 'object' && obj.message.role === 'assistant');
    if (!isAssistant) {
      continue;
    }
    const content =
      obj.message && typeof obj.message === 'object' && obj.message.content !== undefined
        ? obj.message.content
        : obj.content;
    const text = extractTextContent(content);
    if (text.trim()) {
      return text;
    }
  }

  return '';
}

/**
 * Returns true iff the last non-empty line of `text` starts with `NEEDS-OWNER:`.
 */
export function needsOwner(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return false;
  }

  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const trimmed = lines[i]?.trim();
    if (!trimmed) {
      continue;
    }
    return trimmed.startsWith('NEEDS-OWNER:');
  }

  return false;
}

/**
 * Builds the command and argv for running pnpm without `shell: true`.
 */
export function buildPnpmSpawnSpec(args, platform = process.platform) {
  if (platform === 'win32') {
    return {
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', 'pnpm', ...args],
    };
  }
  return {
    command: 'pnpm',
    args,
  };
}

/**
 * Runs pnpm via `spawnSync` without `shell: true` and with a default timeout.
 */
export function runPnpm(args, options = {}) {
  const spec = buildPnpmSpawnSpec(args);
  return spawnSync(spec.command, spec.args, {
    timeout: DEFAULT_SPAWN_TIMEOUT_MS,
    ...options,
  });
}

const BLOCK_PREFIX =
  'verify:fast failed. Fix it, do not weaken tests. If you are blocked on the owner, end your message with NEEDS-OWNER: <what you need>.';

/**
 * Builds the Stop-hook JSON object blocking completion with the last 60 lines of output.
 */
export function buildBlockOutput(outputText, maxLines = 60) {
  const trimmed = (outputText ?? '').trimEnd();
  if (!trimmed) {
    return {
      decision: 'block',
      reason: BLOCK_PREFIX,
    };
  }

  const lines = trimmed.split(/\r?\n/);
  const tail = lines.slice(-maxLines).join('\n');
  return {
    decision: 'block',
    reason: `${BLOCK_PREFIX}\n\n${tail}`,
  };
}

/** True if any line of `text` is `TEST-CHANGES: <reason>`. */
export function testChangesExplained(text) {
  return typeof text === 'string' && /^[ \t]*TEST-CHANGES:[ \t]*\S/m.test(text);
}

const GUARD_PREFIX =
  'The test-weakening guard has findings. Restore the tests, or if the change is intended, explain it on its own line as TEST-CHANGES: <why> in every final message on this branch (and in the PR description). If you are blocked on the owner, end your message with NEEDS-OWNER: <what you need>.';

/**
 * Decides what the Stop hook does with a `guard --worktree --strict` run: `error` when the guard
 * could not run, `block` or `warn` on findings, else undefined.
 */
export function guardVerdict({ status, stdout, stderr, error }, assistantText) {
  const output = (stdout ?? '').trim();
  // pnpm also exits 1 when it cannot run the script, so require the guard's own words.
  if (status !== 1 || !output.includes('potential test-weakening')) {
    return status === 0 && !error
      ? undefined
      : { action: 'error', text: (stderr ?? '').trim() || error?.message || `exit ${status}` };
  }
  if (testChangesExplained(assistantText) || needsOwner(assistantText)) {
    return { action: 'warn', text: output };
  }
  return { action: 'block', text: `${GUARD_PREFIX}\n\n${output}` };
}

// Antigravity sends camelCase keys (hookEventName); Claude Code sends hook_event_name.
export function isAgyInput(input) {
  return typeof input?.hookEventName === 'string';
}

export function editedFilePath(input) {
  return isAgyInput(input) ? input.toolCall?.args?.Path : input?.tool_input?.file_path;
}

// Claude Code stops honoring blocks after 8 in a row; hold Antigravity to the same.
const AGY_MAX_CONTINUES = 8;

/** Antigravity also runs Stop on cancel and error; only a normal finish is worth verifying. */
export function shouldRunStop(input) {
  if (!isAgyInput(input)) {
    return true;
  }
  return (
    input.terminationReason === 'NO_TOOL_CALL' && (input.executionNum ?? 0) < AGY_MAX_CONTINUES
  );
}

/**
 * True if an Antigravity transcript shows a file edit inside `repoRoot`, so read-only runs are
 * never told to fix a tree they did not touch.
 * shortcut: edits made through run_command are not seen; CI still catches them.
 */
export function agyEditedRepo(jsonlText, repoRoot) {
  const normalize = (p) => p.replace(/\\/g, '/').toLowerCase();
  const root = `${normalize(repoRoot)}/`;
  return jsonlText.split('\n').some((line) => {
    try {
      return (JSON.parse(line).tool_calls ?? []).some(
        (call) =>
          (call.name === 'write_file' || call.name === 'edit_file') &&
          normalize(call.args.Path).startsWith(root),
      );
    } catch {
      return false;
    }
  });
}

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  agyEditedRepo,
  buildBlockOutput,
  guardVerdict,
  isAgyInput,
  lastAssistantText,
  needsOwner,
  runPnpm,
  shouldVerify,
  shouldRunStop,
  shouldVerifyPaths,
} from './lib.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const GIT_TIMEOUT_MS = 10_000;

function readStdinJson() {
  try {
    const raw = readFileSync(0, 'utf8');
    if (!raw.trim()) {
      return {};
    }
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

// Claude Code passes the last message directly; the transcript is only a fallback for older versions.
function lastMessage(input) {
  if (typeof input.last_assistant_message === 'string' && input.last_assistant_message) {
    return input.last_assistant_message;
  }
  const transcriptPath = input.transcript_path ?? input.transcriptPath;
  if (typeof transcriptPath === 'string' && existsSync(transcriptPath)) {
    try {
      return lastAssistantText(readFileSync(transcriptPath, 'utf8'));
    } catch {
      // No message available: treat as neither explained nor blocked on the owner.
    }
  }
  return '';
}

// Antigravity rejects unknown keys such as systemMessage, so it gets warnings on stderr.
function warn(input, message) {
  if (isAgyInput(input)) {
    process.stderr.write(`stop-verify: ${message}\n`);
    return undefined;
  }
  return { systemMessage: message };
}

// Antigravity's word for "do not stop yet" is "continue".
function block(input, output) {
  return isAgyInput(input) ? { ...output, decision: 'continue' } : output;
}

function checkTestChanges(input) {
  const run = runPnpm(['-s', 'guard', '--worktree', '--strict'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 20 * 1024 * 1024,
  });
  const verdict = guardVerdict(run, lastMessage(input));
  if (!verdict) {
    return undefined;
  }
  if (verdict.action === 'block') {
    return block(input, { decision: 'block', reason: verdict.text });
  }
  if (verdict.action === 'error') {
    process.stderr.write(`stop-verify: warning: test guard did not run: ${verdict.text}\n`);
    return undefined;
  }
  return warn(input, verdict.text);
}

function main(input) {
  if (
    isAgyInput(input) &&
    existsSync(input.transcriptPath) &&
    !agyEditedRepo(readFileSync(input.transcriptPath, 'utf8'), REPO_ROOT)
  ) {
    return undefined;
  }

  const statusRes = spawnSync('git', ['status', '--porcelain'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
  });
  if (statusRes.error || statusRes.status !== 0) {
    const msg = statusRes.error
      ? statusRes.error.message
      : (statusRes.stderr ?? '').trim() || `exit ${statusRes.status}`;
    process.stderr.write(`stop-verify: skipping because git status failed: ${msg}\n`);
    return undefined;
  }

  let verifyNeeded = shouldVerify(statusRes.stdout ?? '');
  if (!verifyNeeded) {
    const mergeBaseRes = spawnSync('git', ['merge-base', 'origin/develop', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
    });
    const mergeBase =
      !mergeBaseRes.error && mergeBaseRes.status === 0 ? (mergeBaseRes.stdout ?? '').trim() : '';
    if (mergeBase) {
      const diffRes = spawnSync('git', ['diff', '--name-only', `${mergeBase}..HEAD`], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        timeout: GIT_TIMEOUT_MS,
      });
      if (!diffRes.error && diffRes.status === 0) {
        verifyNeeded = shouldVerifyPaths(diffRes.stdout ?? '');
      }
    }
  }

  if (!verifyNeeded) {
    return undefined;
  }

  if (!existsSync(join(REPO_ROOT, 'node_modules'))) {
    process.stderr.write('stop-verify: warning: node_modules missing; skipping verify:fast.\n');
    return undefined;
  }

  const pnpmCheck = runPnpm(['--version'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
  });
  if (pnpmCheck.error || pnpmCheck.status !== 0) {
    process.stderr.write('stop-verify: warning: pnpm not available; skipping verify:fast.\n');
    return undefined;
  }

  const result = runPnpm(['-s', 'verify:fast'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 20 * 1024 * 1024,
  });

  if (result.status === 0 && !result.error) {
    return checkTestChanges(input);
  }

  if (needsOwner(lastMessage(input))) {
    return warn(input, 'Change is NOT verified (verify:fast failed).');
  }

  const combined = [result.stdout ?? '', result.stderr ?? '', result.error?.message ?? '']
    .filter(Boolean)
    .join('\n');
  return block(input, buildBlockOutput(combined, 60));
}

const input = readStdinJson();
const output = shouldRunStop(input) ? main(input) : undefined;
// Antigravity expects a JSON object back even when there is nothing to say.
if (output || isAgyInput(input)) {
  process.stdout.write(`${JSON.stringify(output ?? {})}\n`);
}

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  buildBlockOutput,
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

function main(input) {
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
    return 0;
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
    return 0;
  }

  if (!existsSync(join(REPO_ROOT, 'node_modules'))) {
    process.stderr.write('stop-verify: warning: node_modules missing; skipping verify:fast.\n');
    return 0;
  }

  const pnpmCheck = runPnpm(['--version'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
  });
  if (pnpmCheck.error || pnpmCheck.status !== 0) {
    process.stderr.write('stop-verify: warning: pnpm not available; skipping verify:fast.\n');
    return 0;
  }

  const result = runPnpm(['-s', 'verify:fast'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 300_000,
    maxBuffer: 20 * 1024 * 1024,
  });

  if (result.status === 0 && !result.error) {
    return 0;
  }

  // Claude Code passes the last message directly; the transcript is only a fallback for older versions.
  const transcriptPath = input.transcript_path ?? input.transcriptPath;
  let assistantMsg =
    typeof input.last_assistant_message === 'string' ? input.last_assistant_message : '';
  if (!assistantMsg && typeof transcriptPath === 'string' && existsSync(transcriptPath)) {
    try {
      assistantMsg = lastAssistantText(readFileSync(transcriptPath, 'utf8'));
    } catch {
      // No message available: treat as not blocked on the owner.
    }
  }

  if (needsOwner(assistantMsg)) {
    const warning = 'Change is NOT verified (verify:fast failed).';
    if (isAgyInput(input)) {
      process.stderr.write(`stop-verify: ${warning}\n`);
    } else {
      process.stdout.write(`${JSON.stringify({ systemMessage: warning })}\n`);
    }
    return 0;
  }

  const combined = [result.stdout ?? '', result.stderr ?? '', result.error?.message ?? '']
    .filter(Boolean)
    .join('\n');
  const block = buildBlockOutput(combined, 60);
  // Antigravity's word for "do not stop yet" is "continue".
  const output = isAgyInput(input) ? { ...block, decision: 'continue' } : block;
  process.stdout.write(`${JSON.stringify(output)}\n`);
  return 0;
}

const input = readStdinJson();
process.exitCode = shouldRunStop(input) ? main(input) : 0;

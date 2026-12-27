import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { editedFilePath, isAgyInput, runPnpm } from './lib.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const FORMATTABLE_EXT_RE = /\.(?:ts|tsx|js|mjs|json|md|yml|yaml)$/;
const IGNORED_PATH_RE = /(?:^|[\\/])(?:node_modules(?:[\\/]|$)|pnpm-lock\.yaml$)/;
const FORMAT_TIMEOUT_MS = 30_000;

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
  const filePath = editedFilePath(input);

  if (typeof filePath !== 'string' || !filePath) {
    return;
  }

  if (IGNORED_PATH_RE.test(filePath) || !FORMATTABLE_EXT_RE.test(filePath)) {
    return;
  }

  const prettierBin = join(REPO_ROOT, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
  if (existsSync(prettierBin)) {
    spawnSync(process.execPath, [prettierBin, '--write', filePath], {
      cwd: REPO_ROOT,
      stdio: 'ignore',
      timeout: FORMAT_TIMEOUT_MS,
    });
    return;
  }

  runPnpm(['exec', 'prettier', '--write', filePath], {
    cwd: REPO_ROOT,
    stdio: 'ignore',
    timeout: FORMAT_TIMEOUT_MS,
  });
}

const input = readStdinJson();
main(input);
// Antigravity expects a JSON object back from every hook.
if (isAgyInput(input)) {
  process.stdout.write('{}\n');
}
process.exitCode = 0;

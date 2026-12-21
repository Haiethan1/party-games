import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export type Verdict = 'ok' | 'changes' | 'unknown';

export const MAX_DIFF_CHARS = 120_000;
const TRUNCATION_MARKER = '\n\n[... diff truncated at 120000 chars ...]\n';

/**
 * Build the independent reviewer prompt from the rubric, PR metadata, and diff.
 * Truncates diffs larger than `maxDiffChars` with a visible marker.
 */
export function buildPrompt(
  rubricText: string,
  prTitle: string,
  prBody: string,
  diffText: string,
  maxDiffChars = MAX_DIFF_CHARS,
): string {
  const truncatedDiff =
    diffText.length > maxDiffChars
      ? `${diffText.slice(0, maxDiffChars)}${TRUNCATION_MARKER}`
      : diffText;

  return [
    'You are an independent read-only code reviewer. Evaluate this PR against the rubric below and follow the required output format strictly.',
    '',
    '## Rubric',
    rubricText.trim(),
    '',
    '## Pull Request',
    `Title: ${prTitle.trim() || '(no title)'}`,
    '',
    'Description:',
    prBody.trim() || '(empty)',
    '',
    '## Diff',
    '```diff',
    truncatedDiff,
    '```',
  ].join('\n');
}

/**
 * Extract the reviewer verdict from the final VERDICT line of the response.
 */
export function parseVerdict(text: string): Verdict {
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim();
    if (!line) continue;
    const match = line.match(/^(?:[*_`#\s>-])*VERDICT\s*:\s*(.+?)(?:[*_`.\s])*$/i);
    if (!match?.[1]) continue;
    const raw = match[1].trim().toLowerCase();
    if (raw === 'ok') return 'ok';
    if (
      raw === 'changes needed' ||
      raw === 'changes-needed' ||
      raw === 'changes_needed' ||
      raw === 'changes'
    ) {
      return 'changes';
    }
    return 'unknown';
  }
  return 'unknown';
}

function extractResponse(stdout: string): string {
  const trimmed = stdout.trim();
  const tryParse = (candidate: string): string | null => {
    try {
      const parsed = JSON.parse(candidate) as { response?: unknown };
      return typeof parsed.response === 'string' ? parsed.response : null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(trimmed);
  if (direct !== null) return direct;

  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim();
    if (!line?.startsWith('{')) continue;
    const fromLine = tryParse(line);
    if (fromLine !== null) return fromLine;
  }

  throw new Error('Reviewer output did not contain a JSON object with a string "response" field.');
}

/**
 * Compute the relative and absolute paths for the temporary reviewer prompt file.
 */
export function getPromptFilePaths(
  repoRoot: string,
  prNumber: string,
): { absolutePath: string; relativePath: string } {
  const relativePath = `.review-tmp/prompt-${prNumber}.md`;
  return {
    absolutePath: path.join(repoRoot, '.review-tmp', `prompt-${prNumber}.md`),
    relativePath,
  };
}

/**
 * Build the short CLI instruction telling the reviewer to read the prompt file.
 */
export function buildShortReviewerArg(relativePromptPath: string): string {
  return `Read the file ${relativePromptPath} (relative to the current directory) and follow the instructions in it exactly. Output only the review.`;
}

export function runReviewer(prompt: string, repoRoot: string, prNumber: string): string {
  const env = process.env;
  const reviewerCmd = process.env.REVIEWER_CMD?.trim();

  if (reviewerCmd) {
    const parts = reviewerCmd.split(/\s+/);
    const cmd = parts[0];
    if (!cmd) {
      throw new Error('REVIEWER_CMD is empty.');
    }
    return execFileSync(cmd, parts.slice(1), {
      input: prompt,
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      maxBuffer: 50 * 1024 * 1024,
    });
  }

  const script = process.env.AGY_RUN;
  if (!script) {
    throw new Error(
      'No reviewer configured. Set REVIEWER_CMD to a command that reads the prompt on stdin and prints the review.',
    );
  }
  const { absolutePath, relativePath } = getPromptFilePaths(repoRoot, prNumber);
  const shortArg = buildShortReviewerArg(relativePath);

  mkdirSync(path.dirname(absolutePath), { recursive: true });
  try {
    writeFileSync(absolutePath, prompt, 'utf8');
    return execFileSync('bash', [script, 'read', shortArg], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      maxBuffer: 50 * 1024 * 1024,
    });
  } finally {
    rmSync(absolutePath, { force: true });
  }
}

/** Footer naming who wrote the review: REVIEWER_NAME, else Gemini when AGY_RUN is set, else AI. */
export function reviewFooter(env: NodeJS.ProcessEnv = process.env): string {
  const writer = env.REVIEWER_NAME?.trim() || (env.AGY_RUN ? 'Gemini' : 'AI');
  return `🤖 Written by ${writer}, automated review, not read by a human`;
}

function postPrComment(prNumber: string, responseText: string): void {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'review-pr-'));
  const bodyFile = path.join(tmpDir, 'comment.md');
  try {
    const body = `## Automated review\n\n${responseText.trim()}\n\n${reviewFooter()}\n`;
    writeFileSync(bodyFile, body, 'utf8');
    execFileSync('gh', ['pr', 'comment', prNumber, '--body-file', bodyFile], {
      encoding: 'utf8',
      stdio: 'inherit',
    });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main(): number {
  const rawArgs = process.argv.slice(2);
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;

  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        'dry-run': { type: 'boolean', default: false },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Invalid arguments: ${message}`);
    return 2;
  }

  const prNumber = parsed.positionals[0];
  if (!prNumber || !/^\d+$/.test(prNumber)) {
    console.error('Usage: pnpm review-pr <pr-number> [--dry-run]');
    return 2;
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, '../../..');
  const rubricPath = path.join(repoRoot, 'REVIEW.md');
  const rubricText = readFileSync(rubricPath, 'utf8');

  const prJson = execFileSync('gh', ['pr', 'view', prNumber, '--json', 'title,body'], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  const prMeta = JSON.parse(prJson) as { title?: string; body?: string };
  const diffText = execFileSync('gh', ['pr', 'diff', prNumber], {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });

  const prompt = buildPrompt(rubricText, prMeta.title ?? '', prMeta.body ?? '', diffText);
  if (parsed.values['dry-run']) {
    console.log(prompt);
    return 0;
  }

  const rawOutput = runReviewer(prompt, repoRoot, prNumber);
  const responseText = extractResponse(rawOutput);
  const verdict = parseVerdict(responseText);

  postPrComment(prNumber, responseText);
  console.log(`Reviewer verdict: ${verdict}`);

  return verdict === 'ok' ? 0 : 1;
}

function isEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntrypoint()) {
  process.exitCode = main();
}

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const COMMENT_MARKER = '<!-- protected-paths -->';

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function globToRegExp(rawGlob: string): RegExp {
  const glob = rawGlob.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  let regex = '^';
  let i = 0;

  while (i < glob.length) {
    if (glob.startsWith('**/', i)) {
      regex += '(?:.*/)?';
      i += 3;
    } else if (glob.startsWith('**', i)) {
      regex += '.*';
      i += 2;
    } else if (glob[i] === '*') {
      regex += '[^/]*';
      i += 1;
    } else {
      regex += escapeRegexChar(glob[i] ?? '');
      i += 1;
    }
  }

  regex += '$';
  return new RegExp(regex);
}

/**
 * Return the subset of `files` matching any non-comment glob in `globs`.
 * `**` crosses `/`; `*` matches within a single path segment.
 */
export function matchProtected(files: string[], globs: string[]): string[] {
  const patterns = globs
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map(globToRegExp);

  if (patterns.length === 0) return [];

  const matched: string[] = [];
  const seen = new Set<string>();

  for (const rawFile of files) {
    const file = rawFile.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (!file || seen.has(file)) continue;
    if (patterns.some((re) => re.test(file))) {
      seen.add(file);
      matched.push(file);
    }
  }

  return matched;
}

export const USAGE = 'Usage: tsx packages/verify/src/protected-paths.ts [--label <pr-number>]';

export type CliParseResult =
  { ok: true; prNumber: string | undefined } | { ok: false; error: string };

export interface ProtectedPathsDeps {
  readGlobs: () => string[];
  readFiles: () => string[];
  labelAndComment: (prNumber: string, matches: string[]) => void;
  log: (line: string) => void;
  error: (line: string) => void;
}

/**
 * Parse CLI arguments for `protected-paths`.
 * Accepts optional `--label <pr-number>` (with optional leading `--`).
 */
export function parseCliArgs(rawArgs: string[]): CliParseResult {
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;

  try {
    const parsed = parseArgs({
      args,
      options: {
        label: { type: 'string' },
      },
      strict: true,
    });
    const prNumber = parsed.values.label;
    if (prNumber !== undefined && !/^\d+$/.test(prNumber)) {
      return { ok: false, error: `Invalid --label value "${prNumber}": expected a PR number.` };
    }
    return { ok: true, prNumber };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

function labelAndCommentPr(prNumber: string, matches: string[]): void {
  execFileSync('gh', ['label', 'create', 'needs-human', '--color', 'd93f0b', '--force'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });

  execFileSync('gh', ['pr', 'edit', prNumber, '--add-label', 'needs-human'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });

  const commentsJson = execFileSync('gh', ['pr', 'view', prNumber, '--json', 'comments'], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  const parsed = JSON.parse(commentsJson) as { comments?: Array<{ body?: string }> };
  const alreadyCommented = (parsed.comments ?? []).some(
    (c) => typeof c.body === 'string' && c.body.includes(COMMENT_MARKER),
  );
  if (alreadyCommented) return;

  const list = matches.map((file) => `- \`${file}\``).join('\n');
  const body = [
    COMMENT_MARKER,
    '### Protected paths touched (`needs-human`)',
    '',
    'This PR modifies protected paths defined in `.github/protected-paths.txt` and requires human review before merging:',
    '',
    list,
    '',
  ].join('\n');

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'protected-paths-'));
  const bodyFile = path.join(tmpDir, 'comment.md');
  try {
    writeFileSync(bodyFile, body, 'utf8');
    execFileSync('gh', ['pr', 'comment', prNumber, '--body-file', bodyFile], {
      encoding: 'utf8',
      stdio: 'inherit',
    });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function defaultDeps(): ProtectedPathsDeps {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const globsPath = path.resolve(here, '../../../.github/protected-paths.txt');
  return {
    readGlobs: () => readFileSync(globsPath, 'utf8').split(/\r?\n/),
    readFiles: () => readFileSync(0, 'utf8').split(/\r?\n/),
    labelAndComment: labelAndCommentPr,
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  };
}

/**
 * CLI entrypoint returning exit code: 0 on success, 1 on PR label/comment failure, 2 on bad args.
 */
export function main(
  rawArgs = process.argv.slice(2),
  deps: ProtectedPathsDeps = defaultDeps(),
): number {
  const parsed = parseCliArgs(rawArgs);
  if (!parsed.ok) {
    deps.error(`Invalid arguments: ${parsed.error}`);
    deps.error(USAGE);
    return 2;
  }

  const globs = deps.readGlobs();
  const files = deps.readFiles();
  const matches = matchProtected(files, globs);
  for (const file of matches) {
    deps.log(file);
  }

  if (matches.length > 0 && parsed.prNumber) {
    try {
      deps.labelAndComment(parsed.prNumber, matches);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      deps.error(`Failed to label/comment PR #${parsed.prNumber}: ${message}`);
      return 1;
    }
  }

  return 0;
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

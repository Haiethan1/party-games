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

function labelAndCommentPr(prNumber: string, matches: string[]): void {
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

function main(): number {
  const rawArgs = process.argv.slice(2);
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;

  let prNumber: string | undefined;
  try {
    const parsed = parseArgs({
      args,
      options: {
        label: { type: 'string' },
      },
      strict: true,
    });
    prNumber = parsed.values.label;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Invalid arguments: ${message}`);
    return 0;
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  const globsPath = path.resolve(here, '../../../.github/protected-paths.txt');
  const globs = readFileSync(globsPath, 'utf8').split(/\r?\n/);
  const files = readFileSync(0, 'utf8').split(/\r?\n/);

  const matches = matchProtected(files, globs);
  for (const file of matches) {
    console.log(file);
  }

  if (matches.length > 0 && prNumber) {
    try {
      labelAndCommentPr(prNumber, matches);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Warning: failed to label/comment PR #${prNumber}: ${message}`);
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

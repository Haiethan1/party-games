import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { analyzeDiff, type Finding } from './analyze.js';

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatSummaryTable(findings: Finding[], base: string, head: string): string {
  if (findings.length === 0) {
    return `### Test-weakening guard (\`${base}...${head}\`)\n\nNo findings.\n`;
  }

  const rows = findings.map((f) => {
    const loc = f.line !== undefined ? `${f.file}:${f.line}` : f.file;
    return `| \`${escapeCell(loc)}\` | \`${escapeCell(f.kind)}\` | ${escapeCell(f.detail)} |`;
  });

  return [
    `### Test-weakening guard (\`${base}...${head}\`)`,
    '',
    '| File | Kind | Detail |',
    '| --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

/**
 * `base...head`, or with `worktree` the merge-base against the files on disk, untracked ones included.
 * The latter stages into a throwaway index and object store, so the repo's own are not touched.
 */
export function readDiff(options: {
  base: string;
  head: string;
  worktree: boolean;
  cwd?: string;
}): string {
  const { base, head, worktree, cwd } = options;
  const git = (args: string[], env = process.env): string =>
    execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 50 * 1024 * 1024,
    });

  // The user's own diff settings would change the headers the parser reads.
  const diff = [
    ...['diff', '--unified=0', '--no-ext-diff', '--no-color'],
    ...['--src-prefix=a/', '--dst-prefix=b/'],
  ];
  if (!worktree) {
    return git([...diff, `${base}...${head}`]);
  }

  const from = git(['merge-base', base, 'HEAD']).trim();
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'guard-index-'));
  try {
    const objects = git(['rev-parse', '--path-format=absolute', '--git-path', 'objects']).trim();
    mkdirSync(path.join(tmp, 'objects'));
    const env = {
      ...process.env,
      GIT_INDEX_FILE: path.join(tmp, 'index'),
      GIT_OBJECT_DIRECTORY: path.join(tmp, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
    };
    git(['read-tree', 'HEAD'], env);
    git(['add', '-A'], env);
    return git([...diff, '--cached', from], env);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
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
        base: { type: 'string', default: 'origin/develop' },
        head: { type: 'string', default: 'HEAD' },
        ci: { type: 'boolean', default: false },
        strict: { type: 'boolean', default: false },
        worktree: { type: 'boolean', default: false },
      },
      strict: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Invalid arguments: ${message}`);
    return 2;
  }

  const { base, head, ci, strict, worktree } = parsed.values;

  let diffText: string;
  try {
    diffText = readDiff({ base, head, worktree });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Failed to run git diff ${base}...${head}: ${message}`);
    return 2;
  }

  const findings = analyzeDiff(diffText);

  if (findings.length === 0) {
    console.log(`No test-weakening findings (${base}...${head}).`);
  } else {
    console.log(`Found ${findings.length} potential test-weakening change(s) (${base}...${head}):`);
    for (const f of findings) {
      const loc = f.line !== undefined ? `${f.file}:${f.line}` : f.file;
      console.log(`- [${f.kind}] ${loc}: ${f.detail}`);
    }
  }

  if (ci && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      formatSummaryTable(findings, base, head),
      'utf8',
    );
  }

  if (strict && findings.length > 0) {
    return 1;
  }

  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = main();
}

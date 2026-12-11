import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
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
      },
      strict: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Invalid arguments: ${message}`);
    return 2;
  }

  const { base, head, ci, strict } = parsed.values;

  let diffText: string;
  try {
    diffText = execFileSync('git', ['diff', '--unified=0', `${base}...${head}`], {
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
    });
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

process.exitCode = main();

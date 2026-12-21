import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type TierId = 'verify:fast' | 'fuzz' | 'coverage' | 'e2e';
export type TierStatus = 'pass' | 'fail' | 'incomplete';
export type OverallVerdict = 'PASS' | 'FAIL' | 'INCOMPLETE';

export interface CommandResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
  output: string;
}

export interface TierSummary {
  id: TierId;
  status: TierStatus;
  reason?: string;
}

export interface VerifyFullResult {
  tiers: TierSummary[];
  verdict: OverallVerdict;
  exitCode: 0 | 1 | 2;
}

export interface CommandSpec {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export type CommandRunner = (spec: CommandSpec) => Promise<CommandResult>;

const SEARCH_ROOTS = ['apps', 'games', 'packages'];
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'e2e', 'coverage']);
const TEST_FILE_RE = /\.(?:test|spec)\.(?:ts|tsx|js|mjs)$/;
const MAX_OUTPUT_CHARS = 256 * 1024;

const PORT_IN_USE_RE =
  /(?:(?:3101|4173)[^\n]*(?:already used|already in use|EADDRINUSE)|(?:already used|already in use|EADDRINUSE)[^\n]*(?:3101|4173))/i;
const MISSING_BROWSER_RE = /Executable doesn't exist|playwright install|download new browsers/i;

function pnpmSpec(args: string[], env?: Record<string, string>): CommandSpec {
  const base: CommandSpec =
    process.platform === 'win32'
      ? { command: 'cmd.exe', args: ['/d', '/s', '/c', 'pnpm', ...args] }
      : { command: 'pnpm', args };
  return env ? { ...base, env } : base;
}

/** Find workspace test files that invoke `runContractSuite(...)`, as repo-relative POSIX paths. */
export function findContractTestFiles(repoRoot: string): string[] {
  const results: string[] = [];

  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          walk(path.join(dir, entry.name));
        }
        continue;
      }
      if (!entry.isFile() || !TEST_FILE_RE.test(entry.name)) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      const content = readFileSync(fullPath, 'utf8');
      if (content.includes('runContractSuite(')) {
        results.push(path.relative(repoRoot, fullPath).split(path.sep).join('/'));
      }
    }
  };

  for (const root of SEARCH_ROOTS) {
    const absRoot = path.join(repoRoot, root);
    if (existsSync(absRoot)) {
      walk(absRoot);
    }
  }

  return results.sort();
}

/** Map a tier's process result into pass, fail, or incomplete. */
export function classifyOutcome(tier: TierId, result: CommandResult): TierSummary {
  if (result.error) {
    return { id: tier, status: 'incomplete', reason: `could not spawn: ${result.error.message}` };
  }
  if (result.signal !== null) {
    return { id: tier, status: 'incomplete', reason: `killed by signal ${result.signal}` };
  }
  if (result.exitCode === 0) {
    return { id: tier, status: 'pass' };
  }
  if (tier === 'e2e') {
    if (PORT_IN_USE_RE.test(result.output)) {
      return { id: tier, status: 'incomplete', reason: 'port 3101 or 4173 already in use' };
    }
    if (MISSING_BROWSER_RE.test(result.output)) {
      return { id: tier, status: 'incomplete', reason: 'Playwright chromium not installed' };
    }
  }
  return { id: tier, status: 'fail', reason: `exit code ${result.exitCode ?? 'unknown'}` };
}

/** Compute overall verdict and exit code: any fail => FAIL (1); else any incomplete => INCOMPLETE (2); else PASS (0). */
export function computeOverallVerdict(tiers: readonly TierSummary[]): {
  verdict: OverallVerdict;
  exitCode: 0 | 1 | 2;
} {
  if (tiers.some((t) => t.status === 'fail')) {
    return { verdict: 'FAIL', exitCode: 1 };
  }
  if (tiers.some((t) => t.status === 'incomplete')) {
    return { verdict: 'INCOMPLETE', exitCode: 2 };
  }
  return { verdict: 'PASS', exitCode: 0 };
}

function defaultRunCommand(spec: CommandSpec, cwd: string): Promise<CommandResult> {
  return new Promise((resolve) => {
    let settled = false;
    let output = '';

    const appendOutput = (chunk: Buffer | string): void => {
      output += chunk.toString();
      if (output.length > MAX_OUTPUT_CHARS) {
        output = output.slice(-MAX_OUTPUT_CHARS);
      }
    };

    const child = spawn(spec.command, spec.args, {
      cwd,
      env: spec.env ? { ...process.env, ...spec.env } : process.env,
      stdio: ['inherit', 'pipe', 'pipe'],
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk);
      appendOutput(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk);
      appendOutput(chunk);
    });

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      resolve({ exitCode: null, signal: null, error, output });
    });

    child.on('close', (exitCode, signal) => {
      if (settled) return;
      settled = true;
      resolve({ exitCode, signal, output });
    });
  });
}

export interface VerifyFullDeps {
  repoRoot?: string;
  runCommand?: CommandRunner;
  log?: (line: string) => void;
}

/** Run all 4 verification tiers in order, continuing even if an earlier tier fails. */
export async function runVerifyFull(deps: VerifyFullDeps = {}): Promise<VerifyFullResult> {
  const repoRoot =
    deps.repoRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const runCommand = deps.runCommand ?? ((spec) => defaultRunCommand(spec, repoRoot));
  const log = deps.log ?? ((line: string) => console.log(line));

  const contractFiles = findContractTestFiles(repoRoot);
  const plan: Array<{ id: TierId; spec: CommandSpec }> = [
    { id: 'verify:fast', spec: pnpmSpec(['verify:fast']) },
    {
      id: 'fuzz',
      spec: pnpmSpec(['exec', 'vitest', 'run', ...contractFiles], { FUZZ_GAMES: '5000' }),
    },
    { id: 'coverage', spec: pnpmSpec(['coverage']) },
    { id: 'e2e', spec: pnpmSpec(['e2e']) },
  ];

  const tiers: TierSummary[] = [];
  for (const { id, spec } of plan) {
    if (id === 'fuzz' && contractFiles.length === 0) {
      tiers.push({ id, status: 'incomplete', reason: 'no contract suite files found' });
      continue;
    }
    const result = await runCommand(spec);
    tiers.push(classifyOutcome(id, result));
  }

  for (const tier of tiers) {
    log(tier.reason ? `${tier.id}: ${tier.status} (${tier.reason})` : `${tier.id}: ${tier.status}`);
  }

  const { verdict, exitCode } = computeOverallVerdict(tiers);
  log(`verify:full: ${verdict}`);

  return { tiers, verdict, exitCode };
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
  const { exitCode } = await runVerifyFull();
  process.exitCode = exitCode;
}

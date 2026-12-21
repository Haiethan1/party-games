import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  classifyOutcome,
  computeOverallVerdict,
  findContractTestFiles,
  runVerifyFull,
  type CommandResult,
  type CommandRunner,
  type TierSummary,
} from './verify-full.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('classifyOutcome', () => {
  it('returns pass when exitCode is 0 with no signal or error', () => {
    const res = classifyOutcome('verify:fast', { exitCode: 0, signal: null, output: '' });
    expect(res).toEqual({ id: 'verify:fast', status: 'pass' });
  });

  it('returns incomplete when command failed to spawn', () => {
    const res = classifyOutcome('fuzz', {
      exitCode: null,
      signal: null,
      error: new Error('spawn pnpm ENOENT'),
      output: '',
    });
    expect(res.status).toBe('incomplete');
    expect(res.reason).toMatch(/spawn/i);
  });

  it('returns incomplete when command was killed by a signal', () => {
    const res = classifyOutcome('coverage', {
      exitCode: null,
      signal: 'SIGTERM',
      output: '',
    });
    expect(res.status).toBe('incomplete');
    expect(res.reason).toMatch(/SIGTERM/);
  });

  it('returns fail on non-zero exit for non-e2e tiers', () => {
    const res = classifyOutcome('verify:fast', {
      exitCode: 1,
      signal: null,
      output: 'EADDRINUSE',
    });
    expect(res).toEqual({ id: 'verify:fast', status: 'fail', reason: 'exit code 1' });
  });

  it('returns incomplete for e2e when port 3101 or 4173 is already in use', () => {
    const pw3101 = classifyOutcome('e2e', {
      exitCode: 1,
      signal: null,
      output:
        'Error: http://localhost:3101/socket.io/?EIO=4&transport=polling is already used, make sure that nothing is running on the port/url',
    });
    expect(pw3101.status).toBe('incomplete');

    const vite4173 = classifyOutcome('e2e', {
      exitCode: 1,
      signal: null,
      output: 'Error: Port 4173 is already in use',
    });
    expect(vite4173.status).toBe('incomplete');

    const eaddr3101 = classifyOutcome('e2e', {
      exitCode: 1,
      signal: null,
      output: 'Error: listen EADDRINUSE: address already in use :::3101',
    });
    expect(eaddr3101.status).toBe('incomplete');
  });

  it('returns incomplete for e2e when Playwright chromium is not installed', () => {
    const missingBrowser = classifyOutcome('e2e', {
      exitCode: 1,
      signal: null,
      output:
        "browserType.launch: Executable doesn't exist at /ms-playwright/chromium-1169/chrome-linux/chrome\nPlease run the following command to download new browsers",
    });
    expect(missingBrowser.status).toBe('incomplete');
  });

  it('returns fail for e2e on a normal test failure', () => {
    const failed = classifyOutcome('e2e', {
      exitCode: 1,
      signal: null,
      output: '1 failed\n  [chromium] › e2e/kit.spec.ts:12:5 › renders hub',
    });
    expect(failed).toEqual({ id: 'e2e', status: 'fail', reason: 'exit code 1' });
  });
});

describe('computeOverallVerdict', () => {
  it('returns PASS (0) when every tier passes', () => {
    const tiers: TierSummary[] = [
      { id: 'verify:fast', status: 'pass' },
      { id: 'fuzz', status: 'pass' },
      { id: 'coverage', status: 'pass' },
      { id: 'e2e', status: 'pass' },
    ];
    expect(computeOverallVerdict(tiers)).toEqual({ verdict: 'PASS', exitCode: 0 });
  });

  it('returns INCOMPLETE (2) when no tier fails and at least one is incomplete', () => {
    const tiers: TierSummary[] = [
      { id: 'verify:fast', status: 'pass' },
      { id: 'fuzz', status: 'pass' },
      { id: 'coverage', status: 'pass' },
      { id: 'e2e', status: 'incomplete', reason: 'port 3101 or 4173 already in use' },
    ];
    expect(computeOverallVerdict(tiers)).toEqual({ verdict: 'INCOMPLETE', exitCode: 2 });
  });

  it('returns FAIL (1) when any tier fails, even if another tier is incomplete', () => {
    const tiers: TierSummary[] = [
      { id: 'verify:fast', status: 'pass' },
      { id: 'fuzz', status: 'fail', reason: 'exit code 1' },
      { id: 'coverage', status: 'pass' },
      { id: 'e2e', status: 'incomplete', reason: 'Playwright chromium not installed' },
    ];
    expect(computeOverallVerdict(tiers)).toEqual({ verdict: 'FAIL', exitCode: 1 });
  });
});

describe('findContractTestFiles', () => {
  it('finds all test files calling runContractSuite and excludes non-contract tests', () => {
    const files = findContractTestFiles(REPO_ROOT);
    expect(files).toEqual(
      expect.arrayContaining([
        'games/challenge24/src/plugin.test.ts',
        'games/thirteen/src/plugin.test.ts',
        'packages/verify/src/reference-plugin.test.ts',
      ]),
    );
    expect(files).not.toContain('packages/verify/src/verify-full.test.ts');
  });
});

describe('runVerifyFull', () => {
  it('runs all 4 tiers in order even when an earlier tier fails and logs summary lines', async () => {
    const calls: Array<{ command: string; args: string[]; env?: Record<string, string> }> = [];
    const logs: string[] = [];

    const responses: CommandResult[] = [
      { exitCode: 1, signal: null, output: 'type error' },
      { exitCode: 0, signal: null, output: '' },
      { exitCode: null, signal: 'SIGKILL', output: '' },
      { exitCode: 1, signal: null, output: 'Error: Port 4173 is already in use' },
    ];

    const runCommand: CommandRunner = async (spec) => {
      calls.push(spec);
      return responses.shift()!;
    };

    const result = await runVerifyFull({
      repoRoot: REPO_ROOT,
      runCommand,
      log: (line) => logs.push(line),
    });

    expect(calls).toHaveLength(4);
    expect(calls[0]?.args).toEqual(['verify:fast']);
    expect(calls[1]?.env?.['FUZZ_GAMES']).toBe('5000');
    expect(calls[1]?.args).toEqual([
      'exec',
      'vitest',
      'run',
      'games/challenge24/src/plugin.test.ts',
      'games/thirteen/src/plugin.test.ts',
      'packages/verify/src/reference-plugin.test.ts',
    ]);
    expect(calls[2]?.args).toEqual(['coverage']);
    expect(calls[3]?.args).toEqual(['e2e']);

    expect(result.tiers.map((t) => [t.id, t.status])).toEqual([
      ['verify:fast', 'fail'],
      ['fuzz', 'pass'],
      ['coverage', 'incomplete'],
      ['e2e', 'incomplete'],
    ]);
    expect(result.verdict).toBe('FAIL');
    expect(result.exitCode).toBe(1);

    expect(logs.some((l) => l.startsWith('verify:fast: fail'))).toBe(true);
    expect(logs.some((l) => l.startsWith('fuzz: pass'))).toBe(true);
    expect(logs.some((l) => l.startsWith('coverage: incomplete'))).toBe(true);
    expect(logs.some((l) => l.startsWith('e2e: incomplete'))).toBe(true);
    expect(logs.at(-1)).toBe('verify:full: FAIL');
  });

  it('prints verify:full: INCOMPLETE and exits 2 when e2e is incomplete and others pass', async () => {
    const logs: string[] = [];
    const runCommand: CommandRunner = async (spec) => {
      if (spec.args[0] === 'e2e') {
        return { exitCode: 1, signal: null, output: "Executable doesn't exist" };
      }
      return { exitCode: 0, signal: null, output: '' };
    };

    const result = await runVerifyFull({
      repoRoot: REPO_ROOT,
      runCommand,
      log: (line) => logs.push(line),
    });

    expect(result.verdict).toBe('INCOMPLETE');
    expect(result.exitCode).toBe(2);
    expect(logs.at(-1)).toBe('verify:full: INCOMPLETE');
  });

  it('prints verify:full: PASS and exits 0 when all 4 tiers pass', async () => {
    const logs: string[] = [];
    const runCommand: CommandRunner = async () => ({ exitCode: 0, signal: null, output: '' });

    const result = await runVerifyFull({
      repoRoot: REPO_ROOT,
      runCommand,
      log: (line) => logs.push(line),
    });

    expect(result.verdict).toBe('PASS');
    expect(result.exitCode).toBe(0);
    expect(logs.at(-1)).toBe('verify:full: PASS');
  });
});

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runMetrics, type CommandRunner } from './metrics.js';

const roots: string[] = [];
function root(report?: unknown): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'metrics-'));
  roots.push(dir);
  if (report !== undefined) {
    mkdirSync(path.join(dir, 'reports/mutation'), { recursive: true });
    writeFileSync(path.join(dir, 'reports/mutation/mutation.json'), JSON.stringify(report));
  }
  return dir;
}
afterEach(() => roots.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const run = (id: number, conclusion: string, attempt = 1, status = 'completed', seconds = 60) => ({
  databaseId: id,
  conclusion,
  attempt,
  status,
  startedAt: '2026-01-01T00:00:00Z',
  updatedAt: new Date(Date.parse('2026-01-01T00:00:00Z') + seconds * 1000).toISOString(),
});
function runner(data: {
  runs?: unknown;
  attempts?: Record<string, string>;
  releases?: unknown;
  issues?: unknown;
  fail?: string;
}): CommandRunner {
  return async ({ command, args }) => {
    expect(command).toBe('gh');
    const key = args.slice(0, 2).join(' ');
    if (key === data.fail) throw Error('unavailable');
    if (key === 'run list') return JSON.stringify(data.runs ?? []);
    if (key === 'run view') {
      const conclusion = data.attempts?.[`${args[2]}-${args[4]}`];
      if (!conclusion) throw Error('attempt unavailable');
      return JSON.stringify({ conclusion });
    }
    if (key === 'release list') return JSON.stringify(data.releases ?? []);
    if (key === 'issue list') return JSON.stringify(data.issues ?? []);
    throw Error('unexpected command');
  };
}
async function lines(data: Parameters<typeof runner>[0], report?: unknown): Promise<string[]> {
  const output: string[] = [];
  await runMetrics({
    repoRoot: root(report),
    runCommand: runner(data),
    log: (line) => output.push(line),
  });
  return output;
}

describe('verification metrics', () => {
  it('calculates median and counts only failure-then-success as flaky', async () => {
    const output = await lines({
      runs: [
        run(1, 'success', 1, 'completed', 60),
        run(2, 'success', 1, 'completed', 180),
        run(3, 'success', 2),
        run(4, 'success', 2),
        run(5, 'success', 2),
        run(6, 'failure'),
        run(7, 'timed_out'),
        run(8, '', 1, 'in_progress'),
        run(9, 'cancelled'),
      ],
      attempts: { '3-1': 'failure', '4-1': 'cancelled', '5-1': 'success' },
    });
    expect(output[0]).toContain('120');
    expect(output[0]).toContain('2 runs');
    expect(output[1]).toContain('1/7');
    expect(output[1]).toContain('14.3%');
  });
  it('reports unavailable for empty data and no release', async () => {
    const output = await lines({});
    expect(output.every((line) => line.includes('not available'))).toBe(true);
    expect(output[3]).toContain('no GitHub release yet');
  });
  it('isolates failures fetching earlier attempts and GitHub commands', async () => {
    const output = await lines({
      runs: [run(1, 'success', 2)],
      releases: [{ tagName: 'v1', publishedAt: '2026-01-01T00:00:00Z', isDraft: false }],
      issues: [],
    });
    expect(output[1]).toContain('not available');
    expect(output[3]).toContain('0 bugs');
    const failed = await lines({
      fail: 'issue list',
      runs: [run(1, 'success')],
      releases: [{ tagName: 'v1', publishedAt: '2026-01-01T00:00:00Z', isDraft: false }],
    });
    expect(failed[0]).not.toContain('not available');
    expect(failed[1]).not.toContain('not available');
    expect(failed[3]).toContain('not available');
  });
  it('reports the underlying command error and falls back to the first line', async () => {
    for (const [message, reason] of [
      [
        'Command failed: gh run list\n\n  authentication required\nmore details',
        'authentication required',
      ],
      ['spawn gh ENOENT', 'spawn gh ENOENT'],
      ['Command failed: gh run list\n', 'Command failed: gh run list'],
    ]) {
      const output: string[] = [];
      await runMetrics({
        repoRoot: root(),
        runCommand: async () => {
          throw Error(message);
        },
        log: (line) => output.push(line),
      });
      expect(output[0]).toContain(`not available (${reason})`);
    }
  });
  it('calculates mutation score using relevant statuses and reports file count and date', async () => {
    const output = await lines(
      {},
      {
        files: {
          a: {
            mutants: ['Killed', 'Timeout', 'Survived', 'NoCoverage', 'Ignored'].map((status) => ({
              status,
            })),
          },
          b: { mutants: [] },
        },
      },
    );
    expect(output[2]).toContain('50.0%');
    expect(output[2]).toContain('2/4');
    expect(output[2]).toContain('2 files');
    expect(output[2]).toMatch(/\d{4}-\d\d-\d\d/);
    expect((await lines({}, { files: { a: { mutants: [{ status: 'Ignored' }] } } }))[2]).toContain(
      'not available',
    );
  });
  it('counts open and closed bugs after the earliest published release', async () => {
    const output = await lines({
      releases: [
        { tagName: 'v2', publishedAt: '2026-02-01T00:00:00Z', isDraft: false },
        { tagName: 'v1', publishedAt: '2026-01-01T00:00:00Z', isDraft: false },
        { tagName: 'draft', publishedAt: '2025-01-01T00:00:00Z', isDraft: true },
      ],
      issues: [
        { number: 1, createdAt: '2025-12-01T00:00:00Z', state: 'OPEN' },
        { number: 2, createdAt: '2026-01-02T00:00:00Z', state: 'OPEN' },
        { number: 3, createdAt: '2026-01-03T00:00:00Z', state: 'CLOSED' },
      ],
    });
    expect(output[3]).toContain('2 bugs');
    expect(output[3]).toContain('1 open');
    expect(output[3]).toContain('v1');
  });
  it('rejects potentially truncated release and issue lists', async () => {
    expect((await lines({ releases: Array(1000).fill({}) }))[3]).toContain('release limit reached');
    expect(
      (
        await lines({
          releases: [{ tagName: 'v1', publishedAt: '2026-01-01T00:00:00Z', isDraft: false }],
          issues: Array(1000).fill({}),
        })
      )[3],
    ).toContain('issue limit reached');
  });
});

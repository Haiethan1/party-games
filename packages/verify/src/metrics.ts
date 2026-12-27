import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type CommandRunner = (spec: { command: string; args: string[] }) => Promise<string>;
const defaultRunner: CommandRunner = ({ command, args }) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { maxBuffer: 10 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });

type Run = {
  databaseId: number;
  attempt: number;
  conclusion: string;
  status: string;
  startedAt: string;
  updatedAt: string;
};
type Release = { tagName: string; publishedAt: string; isDraft: boolean };
type Issue = { number: number; createdAt: string; state: string };
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const validDate = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));
const errorReason = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown error';
  const lines = error.message.split('\n').map((line) => line.trim());
  return (
    lines.find((line) => line && !line.startsWith('Command failed:')) || lines[0] || 'unknown error'
  );
};

export interface MetricsDeps {
  repoRoot?: string;
  runCommand?: CommandRunner;
  log?: (line: string) => void;
}

export async function runMetrics(deps: MetricsDeps = {}): Promise<void> {
  const repoRoot =
    deps.repoRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const runCommand = deps.runCommand ?? defaultRunner;
  const log = deps.log ?? ((line: string) => console.log(line));
  const gh = async (args: string[]): Promise<unknown> =>
    JSON.parse(await runCommand({ command: 'gh', args })) as unknown;
  const report = async (
    label: string,
    window: string,
    calculate: () => Promise<string>,
  ): Promise<void> => {
    try {
      log(`${label}: ${await calculate()} (${window})`);
    } catch (error) {
      log(`${label}: not available (${errorReason(error)}) (${window})`);
    }
  };
  // Share the list, but let each metric handle its failure independently.
  const runsPromise = gh([
    'run',
    'list',
    '--workflow',
    'ci.yml',
    '--event',
    'pull_request',
    '--limit',
    '100',
    '--json',
    'databaseId,attempt,conclusion,status,startedAt,updatedAt',
  ]);
  const runs = async (): Promise<Run[]> => {
    const data = await runsPromise;
    if (
      !Array.isArray(data) ||
      !data.every(
        (r: unknown) =>
          isObject(r) &&
          Number.isInteger(r.databaseId) &&
          typeof r.databaseId === 'number' &&
          r.databaseId > 0 &&
          Number.isInteger(r.attempt) &&
          typeof r.attempt === 'number' &&
          r.attempt > 0 &&
          typeof r.conclusion === 'string' &&
          typeof r.status === 'string',
      )
    )
      throw Error('invalid CI run data');
    return data as Run[];
  };
  const window = 'last 100 pull_request runs of ci.yml';
  await report('CI runtime', window, async () => {
    const selected = (await runs()).filter((r) => r.conclusion === 'success' && r.attempt === 1);
    if (!selected.length) throw Error('no first-attempt successes');
    const durations = selected
      .map((r) => {
        if (!validDate(r.startedAt) || !validDate(r.updatedAt))
          throw Error('invalid run timestamps');
        const duration = (Date.parse(r.updatedAt) - Date.parse(r.startedAt)) / 1000;
        if (duration < 0) throw Error('invalid run duration');
        return duration;
      })
      .sort((a, b) => a - b);
    const middle = Math.floor(durations.length / 2);
    const median =
      durations.length % 2 ? durations[middle]! : (durations[middle - 1]! + durations[middle]!) / 2;
    return `${median} seconds median; ${durations.length} runs`;
  });
  await report('Flake rate', window, async () => {
    const selected = (await runs()).filter(
      (r) => r.status === 'completed' && ['success', 'failure', 'timed_out'].includes(r.conclusion),
    );
    if (!selected.length) throw Error('no eligible completed runs');
    let flaky = 0;
    for (const run of selected.filter((r) => r.conclusion === 'success' && r.attempt > 1)) {
      let failed = false;
      for (let attempt = 1; attempt < run.attempt; attempt++) {
        const data = await gh([
          'run',
          'view',
          String(run.databaseId),
          '--attempt',
          String(attempt),
          '--json',
          'conclusion',
        ]);
        if (!isObject(data) || typeof data.conclusion !== 'string' || !data.conclusion)
          throw Error('invalid earlier attempt data');
        if (['failure', 'timed_out'].includes(data.conclusion)) failed = true;
      }
      if (failed) flaky++;
    }
    return `${((100 * flaky) / selected.length).toFixed(1)}%; ${flaky}/${selected.length} runs`;
  });
  await report('Mutation score', 'latest local mutation report', async () => {
    const filename = path.join(repoRoot, 'reports/mutation/mutation.json');
    if (!existsSync(filename)) throw Error('no report; run pnpm mutate');
    const data: unknown = JSON.parse(readFileSync(filename, 'utf8'));
    if (!isObject(data) || !isObject(data.files)) throw Error('invalid mutation report');
    const files = Object.values(data.files);
    let detected = 0;
    let total = 0;
    for (const file of files) {
      if (!isObject(file) || !Array.isArray(file.mutants)) throw Error('invalid mutation report');
      for (const mutant of file.mutants as unknown[]) {
        if (!isObject(mutant) || typeof mutant.status !== 'string')
          throw Error('invalid mutation report');
        if (['Killed', 'Timeout', 'Survived', 'NoCoverage'].includes(mutant.status)) total++;
        if (['Killed', 'Timeout'].includes(mutant.status)) detected++;
      }
    }
    if (!total) throw Error('no eligible mutants');
    return `${((100 * detected) / total).toFixed(1)}%; ${detected}/${total} mutants; ${files.length} files; modified ${statSync(filename).mtime.toISOString()}`;
  });
  await report(
    'Bugs after release',
    'all bug-labelled issues since first published release; limit 1000',
    async () => {
      const releaseData = await gh([
        'release',
        'list',
        '--limit',
        '1000',
        '--json',
        'tagName,publishedAt,isDraft',
      ]);
      if (!Array.isArray(releaseData)) throw Error('invalid release data');
      if (releaseData.length >= 1000) throw Error('release limit reached');
      if (
        !releaseData.every(
          (r: unknown) =>
            isObject(r) &&
            typeof r.isDraft === 'boolean' &&
            typeof r.tagName === 'string' &&
            (r.isDraft || validDate(r.publishedAt)),
        )
      )
        throw Error('invalid release data');
      const releases = (releaseData as Release[])
        .filter((r) => !r.isDraft)
        .sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
      const first = releases[0];
      if (!first) throw Error('no GitHub release yet');
      const issueData = await gh([
        'issue',
        'list',
        '--label',
        'bug',
        '--state',
        'all',
        '--limit',
        '1000',
        '--json',
        'number,createdAt,state',
      ]);
      if (!Array.isArray(issueData)) throw Error('invalid issue data');
      if (issueData.length >= 1000) throw Error('issue limit reached');
      if (
        !issueData.every(
          (i: unknown) =>
            isObject(i) &&
            typeof i.number === 'number' &&
            validDate(i.createdAt) &&
            (i.state === 'OPEN' || i.state === 'CLOSED'),
        )
      )
        throw Error('invalid issue data');
      const bugs = (issueData as Issue[]).filter(
        (i) => Date.parse(i.createdAt) > Date.parse(first.publishedAt),
      );
      return `${bugs.length} bugs; ${bugs.filter((i) => i.state === 'OPEN').length} open; ${issueData.length} issues sampled; since ${first.tagName} (${first.publishedAt})`;
    },
  );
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
if (isEntrypoint()) await runMetrics();

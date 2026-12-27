import { execFileSync } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ACK_LABEL = 'test-change-ok';

export interface IssueEvent {
  event: string;
  created_at: string;
  actor?: { login: string } | null;
  label?: { name: string };
}

export interface Run {
  created_at: string;
  head_branch: string | null;
  head_repository?: { full_name: string } | null;
}

// The diff changed without a new head SHA's first run on this branch: an older acknowledgement no longer fits.
const DIFF_CHANGED = [
  'head_ref_force_pushed',
  'base_ref_changed',
  'automatic_base_change_succeeded',
];

/** When this branch's own runs of the head started. Another branch may have run the same commit earlier. */
export function runTimesOf(runs: Run[], headRef: string, headRepo: string): string[] {
  return runs
    .filter((r) => r.head_branch === headRef && r.head_repository?.full_name === headRepo)
    .map((r) => r.created_at);
}

/**
 * True if the label is on now, the owner put it there, and they did so after this head was pushed
 * and after the last force-push or base change.
 * `runTimes` are from `runTimesOf`: the earliest is the push, in server time.
 * shortcut: a commit pushed, replaced and later pushed again without force keeps its first run time, so a label
 * from in between covers it. Record the acknowledged SHA if that ever happens.
 */
export function isAcknowledged(events: IssueEvent[], runTimes: string[], owner: string): boolean {
  const last = events
    .filter((e) => e.label?.name === ACK_LABEL && ['labeled', 'unlabeled'].includes(e.event))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .at(-1);
  if (!last || last.event !== 'labeled' || last.actor?.login !== owner || runTimes.length === 0) {
    return false;
  }
  const pushed = Math.min(...runTimes.map((t) => Date.parse(t)));
  const changes = events
    .filter((e) => DIFF_CHANGED.includes(e.event))
    .map((e) => Date.parse(e.created_at));
  return Date.parse(last.created_at) > Math.max(pushed, ...changes);
}

function ghPages<T>(path: string): T[] {
  const out = execFileSync('gh', ['api', '--paginate', '--slurp', path], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  return JSON.parse(out) as T[];
}

// A gh or env failure throws, which fails the job.
function main(): void {
  const { REPO, OWNER, PR, HEAD_SHA, HEAD_REF, HEAD_REPO, GITHUB_OUTPUT } = process.env;
  if (!REPO || !OWNER || !PR || !HEAD_SHA || !HEAD_REF || !HEAD_REPO) {
    throw new Error('REPO, OWNER, PR, HEAD_SHA, HEAD_REF and HEAD_REPO are required');
  }
  const events = ghPages<IssueEvent[]>(`repos/${REPO}/issues/${PR}/events?per_page=100`).flat();
  const runs = ghPages<{ workflow_runs: Run[] }>(
    `repos/${REPO}/actions/runs?head_sha=${HEAD_SHA}&event=pull_request&per_page=100`,
  ).flatMap((page) => page.workflow_runs);
  const runTimes = runTimesOf(runs, HEAD_REF, HEAD_REPO);
  const acked = isAcknowledged(events, runTimes, OWNER);
  console.log(
    acked
      ? `The owner acknowledged the findings for this head (${ACK_LABEL}).`
      : `No acknowledgement for this head: findings fail. The owner can add ${ACK_LABEL} (remove it first if already there).`,
  );
  if (GITHUB_OUTPUT) {
    appendFileSync(GITHUB_OUTPUT, `acked=${acked}\n`, 'utf8');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}

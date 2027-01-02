import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { rngFor, type BotDifficulty } from '@party-games/game-kit';
import { dealHands } from './cards.js';
import { DEFAULT_THIRTEEN_CONFIG } from './config.js';
import { chooseBotAction } from './bot.js';
import { initThirteenFromHands, thirteen } from './plugin.js';

const PLAYERS = ['p1', 'p2', 'p3', 'p4'] as const;

export interface PolicyStats {
  readonly policy: BotDifficulty;
  readonly games: number;
  readonly meanFinish: number;
  readonly finishCounts: readonly [number, number, number, number];
  readonly decisions: number;
  readonly timeMeanMs: number;
  readonly timeP95Ms: number;
  readonly timeMaxMs: number;
}

export interface BotCompareResult {
  readonly seed: string;
  readonly deals: number;
  readonly playedDeals: number;
  readonly skippedInstantWins: number;
  readonly hard: PolicyStats;
  readonly easy: PolicyStats;
}

interface MutableStats {
  policy: BotDifficulty;
  games: number;
  finishSum: number;
  finishCounts: [number, number, number, number];
  decisions: number;
  timeSumMs: number;
  timeMaxMs: number;
  samplesMs: number[];
}

function createMutableStats(policy: BotDifficulty): MutableStats {
  return {
    policy,
    games: 0,
    finishSum: 0,
    finishCounts: [0, 0, 0, 0],
    decisions: 0,
    timeSumMs: 0,
    timeMaxMs: 0,
    samplesMs: [],
  };
}

function finalizeStats(stats: MutableStats): PolicyStats {
  const sorted = [...stats.samplesMs].sort((a, b) => a - b);
  const p95Idx =
    sorted.length > 0 ? Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95)) : 0;
  return {
    policy: stats.policy,
    games: stats.games,
    meanFinish: stats.games > 0 ? stats.finishSum / stats.games : 2.5,
    finishCounts: stats.finishCounts,
    decisions: stats.decisions,
    timeMeanMs: stats.decisions > 0 ? stats.timeSumMs / stats.decisions : 0,
    timeP95Ms: sorted[p95Idx] ?? 0,
    timeMaxMs: stats.timeMaxMs,
  };
}

function runSingleGame(
  initialHands: ReturnType<typeof dealHands>,
  gameSeed: string,
  targetSeat: number,
  targetPolicy: BotDifficulty,
  stats: MutableStats,
  recordTimings: boolean,
): boolean {
  let state = initThirteenFromHands(initialHands, undefined, PLAYERS, gameSeed);
  if (state.over) {
    return false;
  }
  const targetId = PLAYERS[targetSeat]!;
  let step = 0;

  while (!state.over) {
    const actor = state.currentTurn;
    if (!actor) {
      throw new Error('Missing current turn');
    }
    const difficulty: BotDifficulty = actor === targetId ? targetPolicy : 'normal';
    const view = thirteen.viewFor(state, actor);
    const legal = thirteen.legalActions(state, actor);
    const rng = rngFor(gameSeed, step);

    let action;
    if (recordTimings && actor === targetId) {
      const start = performance.now();
      action = chooseBotAction(view, legal, rng.int, difficulty);
      const elapsed = performance.now() - start;
      stats.decisions += 1;
      stats.timeSumMs += elapsed;
      if (elapsed > stats.timeMaxMs) stats.timeMaxMs = elapsed;
      stats.samplesMs.push(elapsed);
    } else {
      action = chooseBotAction(view, legal, rng.int, difficulty);
      if (actor === targetId) {
        stats.decisions += 1;
      }
    }

    state = thirteen.apply(state, action, actor, { seed: gameSeed, step, at: 0 });
    step += 1;
  }

  const rankings = state.rankings;
  if (!rankings) {
    throw new Error('Missing final rankings');
  }
  const pos = rankings.indexOf(targetId);
  if (pos === -1) {
    throw new Error(`Target player ${targetId} missing from rankings`);
  }
  stats.games += 1;
  stats.finishSum += pos + 1;
  stats.finishCounts[pos] = (stats.finishCounts[pos] ?? 0) + 1;
  return true;
}

/**
 * Compares Hard and Easy bot policies against three Normal bots across seeded deals,
 * rotating the tested policy through all four seats on each identical deal.
 */
export function compareBots(
  seed = 'bot-compare-311',
  deals = 500,
  recordTimings = false,
): BotCompareResult {
  if (!Number.isSafeInteger(deals) || deals < 1) {
    throw new RangeError('Deals must be a positive integer');
  }

  const hardStats = createMutableStats('hard');
  const easyStats = createMutableStats('easy');
  let playedDeals = 0;
  let skippedInstantWins = 0;

  for (let i = 0; i < deals; i++) {
    const dealSeed = `${seed}:deal:${i}`;
    const hands = dealHands(rngFor(dealSeed, 0), DEFAULT_THIRTEEN_CONFIG.suitOrder);
    const probe = initThirteenFromHands(hands, undefined, PLAYERS, dealSeed);
    if (probe.over) {
      skippedInstantWins += 1;
      continue;
    }
    playedDeals += 1;

    for (let seat = 0; seat < 4; seat++) {
      runSingleGame(hands, `${dealSeed}:hard:s${seat}`, seat, 'hard', hardStats, recordTimings);
      runSingleGame(hands, `${dealSeed}:easy:s${seat}`, seat, 'easy', easyStats, recordTimings);
    }
  }

  return {
    seed,
    deals,
    playedDeals,
    skippedInstantWins,
    hard: finalizeStats(hardStats),
    easy: finalizeStats(easyStats),
  };
}

function formatStats(stats: PolicyStats): string {
  const [first, second, third, fourth] = stats.finishCounts;
  return [
    `${stats.policy.padEnd(6)} vs 3x normal: mean finish ${stats.meanFinish.toFixed(3)} (neutral 2.500), games ${stats.games}`,
    `  placements 1st=${first} 2nd=${second} 3rd=${third} 4th=${fourth}`,
    `  decisions=${stats.decisions} mean=${stats.timeMeanMs.toFixed(4)}ms p95=${stats.timeP95Ms.toFixed(4)}ms max=${stats.timeMaxMs.toFixed(4)}ms`,
  ].join('\n');
}

function main(): void {
  const seed = process.argv[2] ?? 'bot-compare-311';
  const deals = Number(process.argv[3] ?? '500');
  const result = compareBots(seed, deals, true);
  console.log(
    `Seed: ${result.seed}; deals: ${result.deals} (${result.playedDeals} played, ${result.skippedInstantWins} instant-win skipped); rotations: 4 seats per deal`,
  );
  console.log(formatStats(result.hard));
  console.log(formatStats(result.easy));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

import type { BotDifficulty } from '@party-games/game-kit';
import { compareCards, parseCardId, rankIndex, type Card, type CardId } from './cards.js';
import { calculateTwoPenalty, classifyCombo, isBreakerKind, type Combo } from './combos.js';
import { DEFAULT_THIRTEEN_CONFIG } from './config.js';
import type { ThirteenAction, ThirteenView } from './plugin.js';

/** Minimal view surface a Thirteen bot is allowed to inspect (own hand + public table info only). */
export type ThirteenBotView = Pick<
  ThirteenView,
  | 'players'
  | 'hand'
  | 'handCounts'
  | 'currentTurn'
  | 'lastPlay'
  | 'finishedOrder'
  | 'knockedOut'
  | 'hasPlayed'
>;

export type BotRngInt = (maxExclusive: number) => number;

interface PlayOption {
  readonly action: Extract<ThirteenAction, { type: 'play' }>;
  readonly combo: Combo;
}

function parsePlayCombo(action: ThirteenAction): Combo | null {
  if (action.type !== 'play') {
    return null;
  }
  const cards: Card[] = [];
  for (const id of action.cards) {
    const parsed = parseCardId(id);
    if (!parsed) {
      return null;
    }
    cards.push(parsed);
  }
  return classifyCombo(cards, DEFAULT_THIRTEEN_CONFIG.suitOrder);
}

function isExpensiveCombo(combo: Combo): boolean {
  return isBreakerKind(combo.kind) || combo.cards.some((c) => c.rank === '2');
}

function leadCost(combo: Combo): number {
  const topRank = rankIndex(combo.topCard.rank);
  let rankSum = 0;
  for (const card of combo.cards) {
    rankSum += rankIndex(card.rank);
  }
  const avgRank = rankSum / combo.length;
  return topRank + avgRank - (combo.length - 1) * 2.5;
}

function compareLeadOptions(a: PlayOption, b: PlayOption): number {
  const costDiff = leadCost(a.combo) - leadCost(b.combo);
  if (Math.abs(costDiff) > 1e-9) {
    return costDiff;
  }
  const lengthDiff = b.combo.length - a.combo.length;
  if (lengthDiff !== 0) {
    return lengthDiff;
  }
  return compareCards(a.combo.topCard, b.combo.topCard, DEFAULT_THIRTEEN_CONFIG.suitOrder);
}

function compareFollowOptions(a: PlayOption, b: PlayOption): number {
  const aBreaker = isBreakerKind(a.combo.kind);
  const bBreaker = isBreakerKind(b.combo.kind);
  if (aBreaker !== bBreaker) {
    return aBreaker ? 1 : -1;
  }
  if (aBreaker && bBreaker) {
    const ladder = DEFAULT_THIRTEEN_CONFIG.breakerRules.ladder;
    const tierDiff = ladder.indexOf(a.combo.kind) - ladder.indexOf(b.combo.kind);
    if (tierDiff !== 0) {
      return tierDiff;
    }
  }
  const cardDiff = compareCards(
    a.combo.topCard,
    b.combo.topCard,
    DEFAULT_THIRTEEN_CONFIG.suitOrder,
  );
  if (cardDiff !== 0) {
    return cardDiff;
  }
  return a.combo.length - b.combo.length;
}

function pickBestOption(
  options: readonly PlayOption[],
  cmp: (a: PlayOption, b: PlayOption) => number,
  rngInt: BotRngInt,
): PlayOption {
  let best: PlayOption[] = [];
  for (const option of options) {
    const currentBest = best[0];
    if (!currentBest) {
      best = [option];
      continue;
    }
    const verdict = cmp(option, currentBest);
    if (verdict < 0) {
      best = [option];
    } else if (verdict === 0) {
      best.push(option);
    }
  }
  if (best.length === 1) {
    return best[0]!;
  }
  return best[rngInt(best.length)]!;
}

// Base-5 powers for packing 13 rank counts (each 0..4). 5^13 = 1,220,703,125 < 2^31.
const POW5 = [
  1, 5, 25, 125, 625, 3125, 15625, 78125, 390625, 1953125, 9765625, 48828125, 244140625,
] as const;

interface HandPlan {
  readonly combos: number;
  readonly score: number;
}

function suitOrderIndex(suit: Card['suit']): number {
  return DEFAULT_THIRTEEN_CONFIG.suitOrder.indexOf(suit);
}

function singleControl(rank: number): number {
  if (rank === 12) return 5.5;
  if (rank >= 10) return (rank - 9) * 1.1;
  return rank * 0.08;
}

function pairControl(rank: number): number {
  if (rank === 12) return 9.5;
  if (rank >= 10) return (rank - 8) * 1.1;
  return 0.4 + rank * 0.12;
}

function tripleControl(rank: number): number {
  if (rank === 12) return 12.0;
  return 1.0 + rank * 0.18;
}

function quadControl(rank: number): number {
  return 6.0 + rank * 0.15;
}

function runControl(startRank: number, len: number): number {
  return 0.3 * len + (startRank + len - 1) * 0.18;
}

function pairRunControl(startRank: number, pairs: number): number {
  return (pairs === 4 ? 8.5 : 6.5) + (startRank + pairs - 1) * 0.15;
}

function isBetterPlan(combos: number, score: number, best: HandPlan | null): boolean {
  if (best === null) return true;
  if (combos !== best.combos) return combos < best.combos;
  return score > best.score + 1e-9;
}

/**
 * Memoized minimum-combo partition over rank counts (not card subsets).
 * Minimizes combo count strictly, breaking ties by control/shape value.
 */
function planCounts(counts: number[], key: number, memo: Map<number, HandPlan>): HandPlan {
  if (key === 0) {
    return { combos: 0, score: 0 };
  }
  const cached = memo.get(key);
  if (cached !== undefined) {
    return cached;
  }

  let r = 0;
  while (r < 13 && (counts[r] ?? 0) === 0) {
    r += 1;
  }
  const avail = counts[r]!;
  let best: HandPlan | null = null;

  const tryMove = (nextKey: number, val: number): void => {
    const sub = planCounts(counts, nextKey, memo);
    const combos = 1 + sub.combos;
    const score = val + sub.score;
    if (isBetterPlan(combos, score, best)) {
      best = { combos, score };
    }
  };

  // Same-rank combos: single, pair, triple, quad
  counts[r] = avail - 1;
  tryMove(key - POW5[r]!, singleControl(r));
  counts[r] = avail;

  if (avail >= 2) {
    counts[r] = avail - 2;
    tryMove(key - 2 * POW5[r]!, pairControl(r));
    counts[r] = avail;
  }
  if (avail >= 3) {
    counts[r] = avail - 3;
    tryMove(key - 3 * POW5[r]!, tripleControl(r));
    counts[r] = avail;
  }
  if (avail >= 4) {
    counts[r] = avail - 4;
    tryMove(key - 4 * POW5[r]!, quadControl(r));
    counts[r] = avail;
  }

  // Runs and pair-runs never include rank 12 ('2').
  if (r < 12) {
    // Runs of length >= 3 starting at r
    let runKey = key;
    let maxRunEnd = r;
    while (maxRunEnd < 12 && (counts[maxRunEnd] ?? 0) >= 1) {
      counts[maxRunEnd] = counts[maxRunEnd]! - 1;
      runKey -= POW5[maxRunEnd]!;
      const len = maxRunEnd - r + 1;
      if (len >= 3) {
        tryMove(runKey, runControl(r, len));
      }
      maxRunEnd += 1;
    }
    for (let i = r; i < maxRunEnd; i++) {
      counts[i] = counts[i]! + 1;
    }

    // Pair-runs of 3 or 4 consecutive pairs starting at r
    if (avail >= 2) {
      let prKey = key;
      let prLen = 0;
      while (prLen < 4 && r + prLen < 12 && (counts[r + prLen] ?? 0) >= 2) {
        counts[r + prLen] = counts[r + prLen]! - 2;
        prKey -= 2 * POW5[r + prLen]!;
        prLen += 1;
        if (prLen === 3 || prLen === 4) {
          tryMove(prKey, pairRunControl(r, prLen));
        }
      }
      for (let i = 0; i < prLen; i++) {
        counts[r + i] = counts[r + i]! + 2;
      }
    }
  }

  const result = best ?? { combos: 0, score: 0 };
  memo.set(key, result);
  return result;
}

function buildRankCounts(cardIds: readonly CardId[]): { counts: number[]; key: number } {
  const counts = new Array<number>(13).fill(0);
  for (const id of cardIds) {
    const card = parseCardId(id);
    if (card) {
      const idx = rankIndex(card.rank);
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
  }
  let key = 0;
  for (let i = 0; i < 13; i++) {
    key += (counts[i] ?? 0) * POW5[i]!;
  }
  return { counts, key };
}

function chooseNormalAction(
  view: ThirteenBotView,
  legalActions: readonly ThirteenAction[],
  playOptions: readonly PlayOption[],
  passAction: Extract<ThirteenAction, { type: 'pass' }> | null,
  rngInt: BotRngInt,
): ThirteenAction {
  if (playOptions.length === 0) {
    if (passAction) {
      return passAction;
    }
    return legalActions[rngInt(legalActions.length)]!;
  }

  // Always take an immediate winning play if one is legal.
  const winningPlays = playOptions.filter((opt) => opt.combo.cards.length >= view.hand.length);
  if (winningPlays.length > 0) {
    return pickBestOption(winningPlays, compareFollowOptions, rngInt).action;
  }

  if (view.lastPlay === null) {
    const nonExpensive = playOptions.filter((opt) => !isExpensiveCombo(opt.combo));
    const candidates = nonExpensive.length > 0 ? nonExpensive : playOptions;
    return pickBestOption(candidates, compareLeadOptions, rngInt).action;
  }

  const selfId = view.currentTurn;
  const activeOpponents = view.players.filter(
    (p) => p !== selfId && !view.finishedOrder.includes(p) && !view.knockedOut.includes(p),
  );
  const lastPlayer = view.lastPlay.player;
  const someoneCouldGoOut =
    activeOpponents.some((p) => (view.handCounts[p] ?? 0) <= 2) ||
    (activeOpponents.includes(lastPlayer) && (view.handCounts[lastPlayer] ?? 0) <= 3);
  const onlyBotAboveThree =
    view.hand.length > 3 &&
    activeOpponents.length > 0 &&
    activeOpponents.every((p) => (view.handCounts[p] ?? 0) <= 3);
  const allowExpensive = someoneCouldGoOut || onlyBotAboveThree;

  const nonExpensive = playOptions.filter((opt) => !isExpensiveCombo(opt.combo));
  const candidates = allowExpensive ? playOptions : nonExpensive;

  if (candidates.length === 0) {
    if (passAction) {
      return passAction;
    }
    return pickBestOption(playOptions, compareFollowOptions, rngInt).action;
  }

  return pickBestOption(candidates, compareFollowOptions, rngInt).action;
}

function chooseHardAction(
  view: ThirteenBotView,
  legalActions: readonly ThirteenAction[],
  playOptions: readonly PlayOption[],
  passAction: Extract<ThirteenAction, { type: 'pass' }> | null,
  rngInt: BotRngInt,
): ThirteenAction {
  if (playOptions.length === 0) {
    return passAction ?? legalActions[rngInt(legalActions.length)]!;
  }

  // Always take an immediate winning play.
  const winningPlays = playOptions.filter((opt) => opt.combo.cards.length >= view.hand.length);
  if (winningPlays.length > 0) {
    return pickBestOption(winningPlays, compareFollowOptions, rngInt).action;
  }

  const selfId = view.currentTurn;
  const activeOpponents = view.players.filter(
    (p) => p !== selfId && !view.finishedOrder.includes(p) && !view.knockedOut.includes(p),
  );
  const minOppCards =
    activeOpponents.length > 0
      ? Math.min(...activeOpponents.map((p) => view.handCounts[p] ?? 13))
      : 13;
  const hasNotPlayed = selfId !== null && !view.hasPlayed[selfId];
  const onlyBotAboveThree =
    view.hand.length > 3 &&
    activeOpponents.length > 0 &&
    activeOpponents.every((p) => (view.handCounts[p] ?? 0) <= 3);

  const { counts: fullCounts, key: fullKey } = buildRankCounts(view.hand);
  const memo = new Map<number, HandPlan>();
  const fullPlan = planCounts(fullCounts, fullKey, memo);

  const isLeading = view.lastPlay === null;
  const lastPlayer = view.lastPlay?.player ?? null;
  const lastPlayerActive = lastPlayer !== null && activeOpponents.includes(lastPlayer);
  const lastPlayerCards = lastPlayer !== null ? (view.handCounts[lastPlayer] ?? 13) : 13;
  const lastPlayIsTwo =
    view.lastPlay !== null && view.lastPlay.cards.some((id) => parseCardId(id)?.rank === '2');
  const someoneCouldGoOut = minOppCards <= 2 || (lastPlayerActive && lastPlayerCards <= 3);

  const scorePlay = (opt: PlayOption): number => {
    const combo = opt.combo;
    const remCounts = [...fullCounts];
    let remKey = fullKey;
    for (const c of combo.cards) {
      const idx = rankIndex(c.rank);
      remCounts[idx] = remCounts[idx]! - 1;
      remKey -= POW5[idx]!;
    }
    const remPlan = planCounts(remCounts, remKey, memo);
    const comboDelta = fullPlan.combos - remPlan.combos;
    const topRank = rankIndex(combo.topCard.rank);
    const suitTie = -suitOrderIndex(combo.topCard.suit) * 0.01;
    const expensive = isExpensiveCombo(combo);
    const twoPenaltyPlayed = calculateTwoPenalty(combo.cards, DEFAULT_THIRTEEN_CONFIG.penalties);

    if (isLeading) {
      let score = comboDelta * 12 + remPlan.score * 1.0 + suitTie;

      // Slight preference for shedding multi-card combos when combo count ties.
      score += (combo.length - 1) * 0.35;

      // Don't waste 2s or breakers on early leads unless exiting in 1 combo.
      if (expensive && remPlan.combos > 1 && minOppCards > 2) {
        score -= isBreakerKind(combo.kind) ? 10 : 8;
      }

      // Bonus for leaving a single winning/controlling combo after leading.
      if (remPlan.combos === 1) {
        score += 4;
      }

      // React to low opponent counts when leading.
      if (minOppCards === 1 && combo.kind === 'single') {
        score -= (12 - topRank) * 2.5;
      } else if (minOppCards === 2 && combo.kind === 'single') {
        score -= Math.max(0, 8 - topRank) * 0.9;
      } else if (minOppCards === 2 && combo.kind === 'pair') {
        score -= (12 - topRank) * 0.6;
      }

      // Held 2s risk penalty points when an opponent is close to going out.
      if (minOppCards === 1 && combo.kind === 'single' && twoPenaltyPlayed > 0) {
        score += twoPenaltyPlayed * 1.5;
      }

      return score;
    }

    // Following: score relative to passing (pass = 0).
    let score = 0;

    if (comboDelta >= 1) {
      // Cleanly plays a whole combo from the optimal plan.
      score += comboDelta * 12;
    } else if (comboDelta === 0) {
      // Peels card(s) off an existing combo without reducing turns to empty.
      score -= 3.5;
    } else {
      // Splits a combo into more pieces than passing leaves.
      score += comboDelta * 12;
    }

    // Value preserving high cards / 2s / breakers in the remaining hand.
    score += (remPlan.score - fullPlan.score) * 1.8 + suitTie;

    // Bonus for dropping down to a single remaining combo.
    if (remPlan.combos === 1) {
      score += 10;
    }

    // Chopping a 2 earns points directly; otherwise protect 2s/breakers in early game.
    const choppingTwo = isBreakerKind(combo.kind) && lastPlayIsTwo;
    if (choppingTwo) {
      score += 14;
    } else if (expensive && !someoneCouldGoOut && !onlyBotAboveThree && remPlan.combos > 1) {
      score -= 16;
    }

    // Urgency when an opponent is about to go out.
    if (lastPlayerActive && lastPlayerCards <= 2) {
      score += lastPlayerCards === 1 ? 16 : 8;
      // Prefer a higher blocking card so they cannot easily win the trick back.
      score += topRank * 0.35;
    } else if (someoneCouldGoOut) {
      score += 4;
    }

    // Shedding 2s avoids penalty points when the game is close to ending.
    if (someoneCouldGoOut && twoPenaltyPlayed > 0) {
      score += twoPenaltyPlayed * 1.2;
    }

    // Avoid being knocked out for never having played when the first winner goes out.
    if (hasNotPlayed) {
      if (minOppCards <= 2) {
        score += 20;
      } else if (minOppCards <= 4) {
        score += comboDelta >= 0 ? 6 : 2;
      }
    }

    return score;
  };

  let bestOptions: PlayOption[] = [];
  let bestScore = isLeading ? -Infinity : 0;

  for (const opt of playOptions) {
    const s = scorePlay(opt);
    if (s > bestScore + 1e-9) {
      bestScore = s;
      bestOptions = [opt];
    } else if (Math.abs(s - bestScore) <= 1e-9) {
      bestOptions.push(opt);
    }
  }

  if (bestOptions.length === 0) {
    return passAction ?? playOptions[rngInt(playOptions.length)]!.action;
  }
  if (bestOptions.length === 1) {
    return bestOptions[0]!.action;
  }
  return bestOptions[rngInt(bestOptions.length)]!.action;
}

/**
 * Pure Thirteen bot policy using only the bot's own view and legal actions.
 * Always returns one of the provided `legalActions`.
 */
export function chooseBotAction(
  view: ThirteenBotView,
  legalActions: readonly ThirteenAction[],
  rngInt: BotRngInt,
  difficulty: BotDifficulty = 'normal',
): ThirteenAction {
  if (legalActions.length === 0) {
    throw new Error('chooseBotAction requires at least one legal action');
  }
  if (legalActions.length === 1) {
    return legalActions[0]!;
  }

  const playOptions: PlayOption[] = [];
  let passAction: Extract<ThirteenAction, { type: 'pass' }> | null = null;

  for (const action of legalActions) {
    if (action.type === 'pass') {
      passAction = action;
      continue;
    }
    const combo = parsePlayCombo(action);
    if (combo) {
      playOptions.push({ action, combo });
    }
  }

  if (difficulty === 'easy') {
    // Always take an immediate winning play.
    const winningPlays = playOptions.filter((opt) => opt.combo.cards.length >= view.hand.length);
    if (winningPlays.length > 0) {
      return pickBestOption(winningPlays, compareFollowOptions, rngInt).action;
    }
    // Otherwise roughly half the time pick any legal action at random.
    if (rngInt(2) === 0) {
      return legalActions[rngInt(legalActions.length)]!;
    }
    return chooseNormalAction(view, legalActions, playOptions, passAction, rngInt);
  }

  if (difficulty === 'hard') {
    return chooseHardAction(view, legalActions, playOptions, passAction, rngInt);
  }

  return chooseNormalAction(view, legalActions, playOptions, passAction, rngInt);
}

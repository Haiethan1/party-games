import { compareCards, parseCardId, rankIndex, type Card } from './cards.js';
import { classifyCombo, isBreakerKind, type Combo } from './combos.js';
import { DEFAULT_THIRTEEN_CONFIG } from './config.js';
import type { ThirteenAction, ThirteenView } from './plugin.js';

/** Minimal view surface a Thirteen bot is allowed to inspect (own hand + public table info only). */
export type ThirteenBotView = Pick<
  ThirteenView,
  'players' | 'hand' | 'handCounts' | 'currentTurn' | 'lastPlay' | 'finishedOrder' | 'knockedOut'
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

/**
 * Pure Thirteen bot policy using only the bot's own view and legal actions.
 * Always returns one of the provided `legalActions`.
 */
export function chooseBotAction(
  view: ThirteenBotView,
  legalActions: readonly ThirteenAction[],
  rngInt: BotRngInt,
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

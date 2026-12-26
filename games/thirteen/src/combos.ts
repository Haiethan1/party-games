import {
  RANKS,
  compareCards,
  isRedSuit,
  parseCardId,
  rankIndex,
  type Card,
  type CardId,
  type Rank,
  type Suit,
} from './cards.js';
import type {
  BreakerKind,
  PenaltyValuesConfig,
  ResolvedThirteenConfig,
  TwoComboKind,
} from './config.js';

export type ComboKind = 'single' | 'pair' | 'triple' | 'quad' | 'run' | 'pair_run_3' | 'pair_run_4';

export interface Combo {
  readonly kind: ComboKind;
  /** Number of cards in the combination. */
  readonly length: number;
  /** Sorted cards (rank then suit ascending). */
  readonly cards: readonly Card[];
  /** Highest card in the combination (determines tie-breaking / strength). */
  readonly topCard: Card;
}

export type InstantWinReason = 'thirteen_straight' | 'four_twos' | 'five_pair_run' | 'six_pairs';

/** Maximum actions returned by legalActions() to keep enumeration bounded. */
export const MAX_LEGAL_ACTIONS = 64;

const MAX_PER_CATEGORY_ENUM = 64;

/** Returns true if the combo kind is a breaker (3-pairs, quad, or 4-pairs). */
export function isBreakerKind(kind: ComboKind): kind is BreakerKind {
  return kind === 'pair_run_3' || kind === 'quad' || kind === 'pair_run_4';
}

/** Maps a 2-combo (single/pair/triple of 2s) to its TwoComboKind, or null otherwise. */
export function getTwoComboKind(combo: Combo): TwoComboKind | null {
  if (!combo.cards.every((c) => c.rank === '2')) {
    return null;
  }
  if (combo.kind === 'single') return 'single_2';
  if (combo.kind === 'pair') return 'pair_2';
  if (combo.kind === 'triple') return 'triple_2';
  return null;
}

/** Computes total 2-penalty points for a set of cards. */
export function calculateTwoPenalty(
  cards: readonly Card[],
  penalties: PenaltyValuesConfig,
): number {
  let total = 0;
  for (const card of cards) {
    if (card.rank === '2') {
      total += isRedSuit(card.suit) ? penalties.redTwo : penalties.blackTwo;
    }
  }
  return total;
}

/** Returns the top breaker kind from config (last entry of breakerRules.ladder). */
export function getTopBreakerKind(config: ResolvedThirteenConfig): BreakerKind {
  const ladder = config.breakerRules.ladder;
  const top = ladder[ladder.length - 1];
  if (!top) {
    throw new Error('breakerRules.ladder cannot be empty');
  }
  return top;
}

/**
 * Classifies a non-empty list of unique valid cards into a legal 13 combo,
 * or returns null if the cards do not form a valid combo.
 */
export function classifyCombo(
  cards: readonly Card[],
  suitOrder: readonly [Suit, Suit, Suit, Suit],
): Combo | null {
  const n = cards.length;
  if (n === 0) {
    return null;
  }
  const seen = new Set<CardId>();
  for (const c of cards) {
    if (seen.has(c.id)) {
      return null;
    }
    seen.add(c.id);
  }

  const sorted = [...cards].sort((a, b) => compareCards(a, b, suitOrder));
  const topCard = sorted[n - 1];
  const firstCard = sorted[0];
  if (!topCard || !firstCard) {
    return null;
  }

  if (n === 1) {
    return { kind: 'single', length: 1, cards: sorted, topCard };
  }

  const allSameRank = sorted.every((c) => c.rank === firstCard.rank);
  if (n === 2) {
    return allSameRank ? { kind: 'pair', length: 2, cards: sorted, topCard } : null;
  }
  if (n === 3 && allSameRank) {
    return { kind: 'triple', length: 3, cards: sorted, topCard };
  }
  if (n === 4 && allSameRank) {
    return { kind: 'quad', length: 4, cards: sorted, topCard };
  }

  // Check run of 3+ consecutive ranks (2 never allowed; A high only, no wrap).
  if (n >= 3 && n <= 12 && sorted.every((c) => c.rank !== '2')) {
    let isRun = true;
    const baseRank = rankIndex(firstCard.rank);
    for (let i = 1; i < n; i++) {
      const curr = sorted[i];
      if (!curr || rankIndex(curr.rank) !== baseRank + i) {
        isRun = false;
        break;
      }
    }
    if (isRun) {
      return { kind: 'run', length: n, cards: sorted, topCard };
    }
  }

  // Check pair-runs of 3 or 4 consecutive pairs (2 never included).
  if ((n === 6 || n === 8) && sorted.every((c) => c.rank !== '2')) {
    const numPairs = n / 2;
    let isPairRun = true;
    let prevPairRank = -1;
    for (let i = 0; i < numPairs; i++) {
      const c0 = sorted[i * 2];
      const c1 = sorted[i * 2 + 1];
      if (!c0 || !c1 || c0.rank !== c1.rank) {
        isPairRun = false;
        break;
      }
      const r = rankIndex(c0.rank);
      if (i > 0 && r !== prevPairRank + 1) {
        isPairRun = false;
        break;
      }
      prevPairRank = r;
    }
    if (isPairRun) {
      return {
        kind: numPairs === 3 ? 'pair_run_3' : 'pair_run_4',
        length: n,
        cards: sorted,
        topCard,
      };
    }
  }

  return null;
}

/** Returns true if `next` legally beats `prev` under the configured rules. */
export function beats(next: Combo, prev: Combo, config: ResolvedThirteenConfig): boolean {
  if (next.kind === prev.kind && next.length === prev.length) {
    return compareCards(next.topCard, prev.topCard, config.suitOrder) > 0;
  }

  if (!isBreakerKind(next.kind)) {
    return false;
  }

  if (isBreakerKind(prev.kind)) {
    const ladder = config.breakerRules.ladder;
    const nextIdx = ladder.indexOf(next.kind);
    const prevIdx = ladder.indexOf(prev.kind);
    return nextIdx !== -1 && prevIdx !== -1 && nextIdx > prevIdx;
  }

  const twoKind = getTwoComboKind(prev);
  if (twoKind !== null) {
    return config.breakerRules.beatsTwoCombos[next.kind].includes(twoKind);
  }

  return false;
}

/**
 * Checks whether a 13-card hand qualifies for an instant win at deal:
 * - 13-card straight (one of every rank 3..2)
 * - four 2s
 * - 5 consecutive pairs (3..A)
 * - 6 pairs (six disjoint rank-pairs, i.e. sum(floor(count[r]/2)) >= 6)
 */
export function detectInstantWin(cardIds: readonly CardId[]): InstantWinReason | null {
  if (cardIds.length !== 13) {
    return null;
  }
  const counts = new Map<Rank, number>();
  for (const id of cardIds) {
    const card = parseCardId(id);
    if (!card) {
      return null;
    }
    counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
  }
  if (counts.size === RANKS.length) {
    return 'thirteen_straight';
  }
  if (counts.get('2') === 4) {
    return 'four_twos';
  }
  let run = 0;
  for (const rank of RANKS) {
    run = rank !== '2' && (counts.get(rank) ?? 0) >= 2 ? run + 1 : 0;
    if (run === 5) {
      return 'five_pair_run';
    }
  }
  let pairCount = 0;
  for (const count of counts.values()) {
    pairCount += Math.floor(count / 2);
  }
  if (pairCount >= 6) {
    return 'six_pairs';
  }
  return null;
}

function parseHand(
  handIds: readonly CardId[],
  suitOrder: readonly [Suit, Suit, Suit, Suit],
): Card[] {
  const cards: Card[] = [];
  for (const id of handIds) {
    const card = parseCardId(id);
    if (!card) {
      throw new Error(`Invalid card id in hand: ${id}`);
    }
    cards.push(card);
  }
  cards.sort((a, b) => compareCards(a, b, suitOrder));
  return cards;
}

function groupByRank(cards: readonly Card[]): Card[][] {
  const groups: Card[][] = Array.from({ length: RANKS.length }, () => []);
  for (const card of cards) {
    groups[rankIndex(card.rank)]?.push(card);
  }
  return groups;
}

function pairsFromGroup(group: readonly Card[]): [Card, Card][] {
  const out: [Card, Card][] = [];
  for (let i = 0; i < group.length; i++) {
    for (let j = i + 1; j < group.length; j++) {
      const a = group[i];
      const b = group[j];
      if (a && b) {
        out.push([a, b]);
      }
    }
  }
  return out;
}

function triplesFromGroup(group: readonly Card[]): [Card, Card, Card][] {
  const out: [Card, Card, Card][] = [];
  for (let i = 0; i < group.length; i++) {
    for (let j = i + 1; j < group.length; j++) {
      for (let k = j + 1; k < group.length; k++) {
        const a = group[i];
        const b = group[j];
        const c = group[k];
        if (a && b && c) {
          out.push([a, b, c]);
        }
      }
    }
  }
  return out;
}

function generatePairRuns(
  byRank: readonly Card[][],
  numPairs: 3 | 4,
  suitOrder: readonly [Suit, Suit, Suit, Suit],
  accept: (combo: Combo) => boolean,
  cap: number,
): Combo[] {
  const results: Combo[] = [];
  const kind: ComboKind = numPairs === 3 ? 'pair_run_3' : 'pair_run_4';
  // Rank 12 ('2') is excluded from pair-runs, so highest start rank is 12 - numPairs.
  for (let start = 0; start <= 12 - numPairs; start++) {
    const rankPairs: [Card, Card][][] = [];
    let ok = true;
    for (let offset = 0; offset < numPairs; offset++) {
      const group = byRank[start + offset];
      if (!group || group.length < 2) {
        ok = false;
        break;
      }
      rankPairs.push(pairsFromGroup(group));
    }
    if (!ok) {
      continue;
    }

    const chosen: Card[] = [];
    const backtrack = (idx: number): void => {
      if (results.length >= cap) {
        return;
      }
      if (idx === numPairs) {
        const sorted = [...chosen];
        const topCard = sorted[sorted.length - 1];
        if (topCard) {
          const combo: Combo = { kind, length: numPairs * 2, cards: sorted, topCard };
          if (accept(combo)) {
            results.push(combo);
          }
        }
        return;
      }
      const options = rankPairs[idx] ?? [];
      for (const [c0, c1] of options) {
        chosen.push(c0, c1);
        backtrack(idx + 1);
        chosen.pop();
        chosen.pop();
        if (results.length >= cap) {
          return;
        }
      }
    };
    backtrack(0);
    if (results.length >= cap) {
      break;
    }
  }
  // Ensure cards in each combo are canonically sorted (they already are by rank then suit).
  void suitOrder;
  return results;
}

function generateRuns(
  byRank: readonly Card[][],
  lengths: readonly number[],
  accept: (combo: Combo) => boolean,
  cap: number,
): Combo[] {
  const results: Combo[] = [];
  for (const len of lengths) {
    if (len < 3 || len > 12) {
      continue;
    }
    for (let start = 0; start <= 12 - len; start++) {
      let ok = true;
      for (let offset = 0; offset < len; offset++) {
        const group = byRank[start + offset];
        if (!group || group.length === 0) {
          ok = false;
          break;
        }
      }
      if (!ok) {
        continue;
      }

      const chosen: Card[] = [];
      const backtrack = (idx: number): void => {
        if (results.length >= cap) {
          return;
        }
        if (idx === len) {
          const sorted = [...chosen];
          const topCard = sorted[sorted.length - 1];
          if (topCard) {
            const combo: Combo = { kind: 'run', length: len, cards: sorted, topCard };
            if (accept(combo)) {
              results.push(combo);
            }
          }
          return;
        }
        const group = byRank[start + idx] ?? [];
        for (const card of group) {
          chosen.push(card);
          backtrack(idx + 1);
          chosen.pop();
          if (results.length >= cap) {
            return;
          }
        }
      };
      backtrack(0);
      if (results.length >= cap) {
        return results;
      }
    }
  }
  return results;
}

export interface EnumeratePlaysOptions {
  readonly mustIncludeCard?: CardId | undefined;
  readonly mustIncludeCards?: readonly CardId[] | undefined;
  readonly onlyTopBreaker?: boolean | undefined;
  readonly limit?: number | undefined;
}

/**
 * Enumerates legal card plays for `handIds` against optional `prevCombo`.
 * Interleaves across combo categories when capping so singles, pairs, triples,
 * breakers, and runs remain represented within `limit`.
 */
export function enumerateLegalPlays(
  handIds: readonly CardId[],
  prevCombo: Combo | null,
  config: ResolvedThirteenConfig,
  opts: EnumeratePlaysOptions = {},
): Combo[] {
  const limit = opts.limit ?? MAX_LEGAL_ACTIONS;
  if (limit <= 0 || handIds.length === 0) {
    return [];
  }

  const cards = parseHand(handIds, config.suitOrder);
  const byRank = groupByRank(cards);
  const topBreaker = getTopBreakerKind(config);

  const accept = (combo: Combo): boolean => {
    if (opts.onlyTopBreaker && combo.kind !== topBreaker) {
      return false;
    }
    if (opts.mustIncludeCard && !combo.cards.some((c) => c.id === opts.mustIncludeCard)) {
      return false;
    }
    if (opts.mustIncludeCards?.some((id) => !combo.cards.some((c) => c.id === id))) {
      return false;
    }
    if (prevCombo !== null && !beats(combo, prevCombo, config)) {
      return false;
    }
    return true;
  };

  const wantKind = (kind: ComboKind): boolean => {
    if (opts.onlyTopBreaker && kind !== topBreaker) {
      return false;
    }
    if (prevCombo === null) {
      return true;
    }
    if (kind === prevCombo.kind) {
      return true;
    }
    if (!isBreakerKind(kind)) {
      return false;
    }
    if (isBreakerKind(prevCombo.kind)) {
      const ladder = config.breakerRules.ladder;
      return ladder.indexOf(kind) > ladder.indexOf(prevCombo.kind);
    }
    const twoKind = getTwoComboKind(prevCombo);
    return twoKind !== null && config.breakerRules.beatsTwoCombos[kind].includes(twoKind);
  };

  const buckets: Combo[][] = [];

  if (wantKind('single')) {
    const singles: Combo[] = [];
    for (const c of cards) {
      const combo: Combo = { kind: 'single', length: 1, cards: [c], topCard: c };
      if (accept(combo)) {
        singles.push(combo);
      }
    }
    if (singles.length > 0) buckets.push(singles);
  }

  if (wantKind('pair')) {
    const pairs: Combo[] = [];
    for (const group of byRank) {
      for (const [a, b] of pairsFromGroup(group)) {
        const combo: Combo = { kind: 'pair', length: 2, cards: [a, b], topCard: b };
        if (accept(combo)) {
          pairs.push(combo);
        }
      }
    }
    if (pairs.length > 0) buckets.push(pairs);
  }

  if (wantKind('triple')) {
    const triples: Combo[] = [];
    for (const group of byRank) {
      for (const [a, b, c] of triplesFromGroup(group)) {
        const combo: Combo = { kind: 'triple', length: 3, cards: [a, b, c], topCard: c };
        if (accept(combo)) {
          triples.push(combo);
        }
      }
    }
    if (triples.length > 0) buckets.push(triples);
  }

  if (wantKind('quad')) {
    const quads: Combo[] = [];
    for (const group of byRank) {
      if (group.length === 4) {
        const top = group[3];
        if (top) {
          const combo: Combo = { kind: 'quad', length: 4, cards: [...group], topCard: top };
          if (accept(combo)) {
            quads.push(combo);
          }
        }
      }
    }
    if (quads.length > 0) buckets.push(quads);
  }

  if (wantKind('pair_run_3')) {
    const pr3 = generatePairRuns(byRank, 3, config.suitOrder, accept, MAX_PER_CATEGORY_ENUM);
    if (pr3.length > 0) buckets.push(pr3);
  }

  if (wantKind('pair_run_4')) {
    const pr4 = generatePairRuns(byRank, 4, config.suitOrder, accept, MAX_PER_CATEGORY_ENUM);
    if (pr4.length > 0) buckets.push(pr4);
  }

  if (wantKind('run')) {
    const runLengths =
      prevCombo !== null && prevCombo.kind === 'run'
        ? [prevCombo.length]
        : [3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const runs = generateRuns(byRank, runLengths, accept, MAX_PER_CATEGORY_ENUM);
    if (runs.length > 0) buckets.push(runs);
  }

  // Round-robin across buckets so all combo categories stay represented within `limit`.
  const out: Combo[] = [];
  let index = 0;
  while (out.length < limit) {
    let addedInRound = false;
    for (const bucket of buckets) {
      const item = bucket[index];
      if (item !== undefined) {
        out.push(item);
        addedInRound = true;
        if (out.length >= limit) {
          break;
        }
      }
    }
    if (!addedInRound) {
      break;
    }
    index += 1;
  }

  return out;
}

/** Returns true if `handIds` contains at least one top-breaker combo beating `prevCombo`. */
export function hasBeatingTopBreaker(
  handIds: readonly CardId[],
  prevCombo: Combo,
  config: ResolvedThirteenConfig,
): boolean {
  return (
    enumerateLegalPlays(handIds, prevCombo, config, {
      onlyTopBreaker: true,
      limit: 1,
    }).length > 0
  );
}

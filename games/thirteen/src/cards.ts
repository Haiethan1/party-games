import type { Rng } from '@party-games/game-kit';

export const SUITS = ['spades', 'clubs', 'diamonds', 'hearts'] as const;
export type Suit = (typeof SUITS)[number];

/** Rank order from lowest ('3') to highest ('2'). */
export const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'] as const;
export type Rank = (typeof RANKS)[number];

export type CardId = string;

export interface Card {
  readonly id: CardId;
  readonly rank: Rank;
  readonly suit: Suit;
}

export const THREE_OF_SPADES: CardId = '3S';

const SUIT_CODE: Record<Suit, string> = {
  spades: 'S',
  clubs: 'C',
  diamonds: 'D',
  hearts: 'H',
};

const CODE_TO_SUIT: Record<string, Suit> = {
  S: 'spades',
  C: 'clubs',
  D: 'diamonds',
  H: 'hearts',
};

const RANK_INDEX: Record<Rank, number> = {
  '3': 0,
  '4': 1,
  '5': 2,
  '6': 3,
  '7': 4,
  '8': 5,
  '9': 6,
  '10': 7,
  J: 8,
  Q: 9,
  K: 10,
  A: 11,
  '2': 12,
};

const RANK_SET = new Set<string>(RANKS);

/** Builds a canonical card ID such as '3S', '10H', or 'AD'. */
export function makeCardId(rank: Rank, suit: Suit): CardId {
  return `${rank}${SUIT_CODE[suit]}`;
}

/** Parses a canonical card ID into a Card, or returns null if invalid. */
export function parseCardId(id: string): Card | null {
  if (id.length < 2 || id.length > 3) {
    return null;
  }
  const suitCode = id.slice(-1);
  const rankStr = id.slice(0, -1);
  const suit = CODE_TO_SUIT[suitCode];
  if (!suit || !RANK_SET.has(rankStr)) {
    return null;
  }
  const rank = rankStr as Rank;
  return { id: makeCardId(rank, suit), rank, suit };
}

/** Returns the 0..12 rank index (3 = 0, A = 11, 2 = 12). */
export function rankIndex(rank: Rank): number {
  return RANK_INDEX[rank];
}

/** Returns true for red suits (diamonds and hearts). */
export function isRedSuit(suit: Suit): boolean {
  return suit === 'diamonds' || suit === 'hearts';
}

/** Creates an unshuffled standard 52-card deck. */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const rank of RANKS) {
    for (const suit of SUITS) {
      deck.push({
        id: makeCardId(rank, suit),
        rank,
        suit,
      });
    }
  }
  return deck;
}

/** Compares two cards by rank then suit according to the configured suitOrder. */
export function compareCards(
  a: Card,
  b: Card,
  suitOrder: readonly [Suit, Suit, Suit, Suit],
): number {
  const rankDiff = RANK_INDEX[a.rank] - RANK_INDEX[b.rank];
  if (rankDiff !== 0) {
    return rankDiff;
  }
  return suitOrder.indexOf(a.suit) - suitOrder.indexOf(b.suit);
}

/** Sorts card IDs ascending by rank then configured suit order. */
export function sortCardIds(
  cardIds: readonly CardId[],
  suitOrder: readonly [Suit, Suit, Suit, Suit],
): CardId[] {
  const parsed = cardIds.map((id) => {
    const card = parseCardId(id);
    if (!card) {
      throw new Error(`Invalid card id: ${id}`);
    }
    return card;
  });
  parsed.sort((a, b) => compareCards(a, b, suitOrder));
  return parsed.map((c) => c.id);
}

/** Deals 4 sorted 13-card hands deterministically using the provided Rng. */
export function dealHands(
  rng: Rng,
  suitOrder: readonly [Suit, Suit, Suit, Suit],
): [CardId[], CardId[], CardId[], CardId[]] {
  const shuffled = rng.shuffle(createDeck());
  const hands: [CardId[], CardId[], CardId[], CardId[]] = [[], [], [], []];
  for (let i = 0; i < 4; i++) {
    const slice = shuffled.slice(i * 13, (i + 1) * 13).map((c) => c.id);
    hands[i] = sortCardIds(slice, suitOrder);
  }
  return hands;
}

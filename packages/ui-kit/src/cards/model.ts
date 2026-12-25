export const SUITS = ['spades', 'clubs', 'diamonds', 'hearts'] as const;
export type Suit = (typeof SUITS)[number];

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
export type Rank = (typeof RANKS)[number];

/** Playing card value object used across card-game UI components. */
export interface PlayingCard {
  readonly id: string;
  readonly rank: Rank;
  readonly suit: Suit;
}

/** Alias for PlayingCard when referenced as a card model type. */
export type CardModel = PlayingCard;

export type CardComparator = (a: PlayingCard, b: PlayingCard) => number;

const SUIT_CODE: Record<Suit, string> = {
  spades: 'S',
  clubs: 'C',
  diamonds: 'D',
  hearts: 'H',
};

export const SUIT_LABEL: Record<Suit, string> = {
  spades: 'spades',
  clubs: 'clubs',
  diamonds: 'diamonds',
  hearts: 'hearts',
};

export const RANK_LABEL: Record<Rank, string> = {
  A: 'Ace',
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  '6': '6',
  '7': '7',
  '8': '8',
  '9': '9',
  '10': '10',
  J: 'Jack',
  Q: 'Queen',
  K: 'King',
};

/** 13-style rank order where 3 is lowest and 2 is highest. */
export const THIRTEEN_RANK_ORDER: Record<Rank, number> = {
  '3': 1,
  '4': 2,
  '5': 3,
  '6': 4,
  '7': 5,
  '8': 6,
  '9': 7,
  '10': 8,
  J: 9,
  Q: 10,
  K: 11,
  A: 12,
  '2': 13,
};

/** Standard rank order where Ace is lowest (1) and King is highest (13). */
export const STANDARD_RANK_ORDER: Record<Rank, number> = {
  A: 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
};

/** Ace-high rank order where 2 is lowest and Ace is highest. */
export const ACE_HIGH_RANK_ORDER: Record<Rank, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

/** 13-style suit order: spades < clubs < diamonds < hearts. */
export const THIRTEEN_SUIT_ORDER: Record<Suit, number> = {
  spades: 1,
  clubs: 2,
  diamonds: 3,
  hearts: 4,
};

/** Bridge / alphabetical suit order: clubs < diamonds < hearts < spades. */
export const STANDARD_SUIT_ORDER: Record<Suit, number> = {
  clubs: 1,
  diamonds: 2,
  hearts: 3,
  spades: 4,
};

/** Deterministic ID for a rank + suit pair (e.g. "AS", "10H"). */
export function cardId(rank: Rank, suit: Suit): string {
  return `${rank}${SUIT_CODE[suit]}`;
}

/** Creates a single PlayingCard object. */
export function makeCard(rank: Rank, suit: Suit): PlayingCard {
  return {
    id: cardId(rank, suit),
    rank,
    suit,
  };
}

/** Creates a fresh standard 52-card deck. */
export function createDeck(): PlayingCard[] {
  const deck: PlayingCard[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push(makeCard(rank, suit));
    }
  }
  return deck;
}

/** True for diamonds and hearts, false for spades and clubs. */
export function isRedSuit(suit: Suit): boolean {
  return suit === 'diamonds' || suit === 'hearts';
}

/** Accessible full name for a card, e.g. "Ace of spades". */
export function formatCardLabel(card: Pick<PlayingCard, 'rank' | 'suit'>): string {
  return `${RANK_LABEL[card.rank]} of ${SUIT_LABEL[card.suit]}`;
}

/** Builds a comparator that sorts primarily by rank, then by suit. */
export function createRankComparator(
  rankOrder: Record<Rank, number> = THIRTEEN_RANK_ORDER,
  suitOrder: Record<Suit, number> = THIRTEEN_SUIT_ORDER,
): CardComparator {
  return (a, b) => {
    const rankDiff = rankOrder[a.rank] - rankOrder[b.rank];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return suitOrder[a.suit] - suitOrder[b.suit];
  };
}

/** Builds a comparator that sorts primarily by suit, then by rank. */
export function createSuitComparator(
  suitOrder: Record<Suit, number> = THIRTEEN_SUIT_ORDER,
  rankOrder: Record<Rank, number> = THIRTEEN_RANK_ORDER,
): CardComparator {
  return (a, b) => {
    const suitDiff = suitOrder[a.suit] - suitOrder[b.suit];
    if (suitDiff !== 0) {
      return suitDiff;
    }
    return rankOrder[a.rank] - rankOrder[b.rank];
  };
}

export const compareThirteenByRank: CardComparator = createRankComparator(
  THIRTEEN_RANK_ORDER,
  THIRTEEN_SUIT_ORDER,
);

export const compareThirteenBySuit: CardComparator = createSuitComparator(
  THIRTEEN_SUIT_ORDER,
  THIRTEEN_RANK_ORDER,
);

export const compareStandardByRank: CardComparator = createRankComparator(
  STANDARD_RANK_ORDER,
  STANDARD_SUIT_ORDER,
);

export const compareStandardBySuit: CardComparator = createSuitComparator(
  STANDARD_SUIT_ORDER,
  STANDARD_RANK_ORDER,
);

/** Returns a new sorted array of cards without mutating the original array. */
export function sortHand(
  cards: readonly PlayingCard[],
  comparator: CardComparator = compareThirteenByRank,
): PlayingCard[] {
  return [...cards].sort(comparator);
}

/** Moves an element from `fromIndex` to `toIndex`, returning a new array. */
export function reorderCards<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) {
    return [...items];
  }
  next.splice(toIndex, 0, moved);
  return next;
}

/** Moves a card by a relative offset (e.g. -1 left, +1 right), clamped to bounds. */
export function moveCard<T>(items: readonly T[], index: number, delta: number): T[] {
  if (index < 0 || index >= items.length || delta === 0) {
    return [...items];
  }
  const targetIndex = Math.max(0, Math.min(items.length - 1, index + delta));
  return reorderCards(items, index, targetIndex);
}

/** Inserts the selected cards together at an index in the remaining hand. */
export function moveCardGroup(
  cards: readonly PlayingCard[],
  ids: readonly string[],
  index: number,
): PlayingCard[] {
  const selected = new Set(ids);
  const group = cards.filter((card) => selected.has(card.id));
  const remaining = cards.filter((card) => !selected.has(card.id));
  remaining.splice(Math.max(0, Math.min(remaining.length, index)), 0, ...group);
  return remaining;
}

/** True when staged pre-move cards were prepared against an older board stateVersion. */
export function isStagingStale(
  stateVersion: number,
  stagedAtVersion: number | null | undefined,
  cardCount: number,
): boolean {
  return (
    cardCount > 0 &&
    stagedAtVersion !== null &&
    stagedAtVersion !== undefined &&
    stateVersion > stagedAtVersion
  );
}

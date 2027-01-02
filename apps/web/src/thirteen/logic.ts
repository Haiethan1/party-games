import {
  DEFAULT_THIRTEEN_CONFIG,
  THREE_OF_SPADES,
  beats,
  classifyCombo,
  enumerateLegalPlays,
  getTopBreakerKind,
  parseCardId,
  type Card,
  type CardId,
  type Combo,
  type ComboKind,
  type InstantWinReason,
  type ThirteenAction,
  type ThirteenView,
} from '@party-games/thirteen';
import { compareThirteenByRank, makeCard, sortHand, type PlayingCard } from '@party-games/ui-kit';

export interface PlayEvaluation {
  readonly canPlay: boolean;
  readonly action: ThirteenAction | null;
  readonly combo: Combo | null;
  readonly disabledReason: string | null;
}

export interface PassEvaluation {
  readonly canPass: boolean;
  readonly disabledReason: string | null;
}

export function evaluateHints(
  view: ThirteenView,
  playerId: string,
): {
  disabledIds: string[];
  recommendPass: boolean;
} {
  if (
    view.over ||
    view.currentTurn !== playerId ||
    view.finishedOrder.includes(playerId) ||
    view.knockedOut.includes(playerId)
  ) {
    return { disabledIds: [], recommendPass: false };
  }
  const previousCards = view.lastPlay ? parseAllCards(view.lastPlay.cards) : null;
  const previous = previousCards
    ? classifyCombo(previousCards, DEFAULT_THIRTEEN_CONFIG.suitOrder)
    : null;
  const invalidPrevious = view.lastPlay !== null && previous === null;
  const disabledIds = view.hand.filter(
    (id) =>
      invalidPrevious ||
      enumerateLegalPlays(view.hand, previous, DEFAULT_THIRTEEN_CONFIG, {
        mustIncludeCards: view.isFirstPlayOfGame ? [THREE_OF_SPADES, id] : [id],
        onlyTopBreaker: view.lastPlay !== null && view.passed.includes(playerId),
        limit: 1,
      }).length === 0,
  );
  return {
    disabledIds,
    recommendPass: evaluatePass(view, playerId).canPass && disabledIds.length === view.hand.length,
  };
}

/** Converts a @party-games/thirteen CardId (e.g. '3S') into a ui-kit PlayingCard, or null if invalid. */
export function toPlayingCard(id: CardId): PlayingCard | null {
  const parsed = parseCardId(id);
  if (!parsed) {
    return null;
  }
  return makeCard(parsed.rank, parsed.suit);
}

/** Converts an array of CardIds into PlayingCards, skipping invalid IDs. */
export function toPlayingCards(ids: readonly CardId[]): PlayingCard[] {
  const cards: PlayingCard[] = [];
  for (const id of ids) {
    const card = toPlayingCard(id);
    if (card) {
      cards.push(card);
    }
  }
  return cards;
}

/**
 * Reconciles user-ordered hand cards with the authoritative server hand.
 * Preserves existing manual order for cards still in hand and appends new cards sorted by 13-rank.
 */
export function reconcileHandOrder(
  currentOrder: readonly PlayingCard[],
  serverHandIds: readonly CardId[],
): PlayingCard[] {
  const serverSet = new Set(serverHandIds);
  const kept: PlayingCard[] = [];
  const keptIds = new Set<string>();

  for (const card of currentOrder) {
    if (serverSet.has(card.id) && !keptIds.has(card.id)) {
      kept.push(card);
      keptIds.add(card.id);
    }
  }

  const missingIds = serverHandIds.filter((id) => !keptIds.has(id));
  if (missingIds.length === 0) {
    return kept;
  }

  const missingCards = sortHand(toPlayingCards(missingIds), compareThirteenByRank);
  return [...kept, ...missingCards];
}

export const THIRTEEN_PLAYER_COUNT = 4;

export type TableSeatPosition = 'left' | 'top' | 'right';

export interface TableOpponentSlot {
  readonly playerId: string;
  readonly position: TableSeatPosition;
}

/**
 * Maps the 3 clockwise opponent IDs (from getOpponentSeats) in a 4-player Thirteen game
 * to top-down table positions (`left`, `top`, `right`).
 * Returns `null` when `opponentIds.length !== 3` so non-4p states are treated as invalid.
 */
export function mapOpponentsToTablePositions(
  opponentIds: readonly string[],
): TableOpponentSlot[] | null {
  if (opponentIds.length !== THIRTEEN_PLAYER_COUNT - 1) {
    return null;
  }
  return [
    { playerId: opponentIds[0]!, position: 'left' },
    { playerId: opponentIds[1]!, position: 'top' },
    { playerId: opponentIds[2]!, position: 'right' },
  ];
}

/** Returns opponent player IDs in clockwise seating order starting right after `selfId`. */
export function getOpponentSeats(players: readonly string[], selfId: string): string[] {
  const selfIdx = players.indexOf(selfId);
  if (selfIdx === -1) {
    return players.filter((p) => p !== selfId);
  }
  const opponents: string[] = [];
  for (let offset = 1; offset < players.length; offset++) {
    const p = players[(selfIdx + offset) % players.length];
    if (p !== undefined) {
      opponents.push(p);
    }
  }
  return opponents;
}

/** Returns 1-based finished rank for a player (from rankings or finishedOrder), or undefined if active/KO. */
export function getPlayerRank(view: ThirteenView, playerId: string): number | undefined {
  if (view.rankings) {
    const idx = view.rankings.indexOf(playerId);
    return idx >= 0 ? idx + 1 : undefined;
  }
  const idx = view.finishedOrder.indexOf(playerId);
  return idx >= 0 ? idx + 1 : undefined;
}

/** Human-readable name for a Thirteen combo kind and length. */
export function formatComboName(kind: ComboKind, length: number): string {
  switch (kind) {
    case 'single':
      return 'Single';
    case 'pair':
      return 'Pair';
    case 'triple':
      return 'Triple';
    case 'quad':
      return 'Quad (breaker)';
    case 'run':
      return `${length}-card run`;
    case 'pair_run_3':
      return '3-pair run (breaker)';
    case 'pair_run_4':
      return '4-pair run (breaker)';
  }
}

/** Public explanation derived entirely from the current view. */
export function explainTableState(
  view: ThirteenView,
  names: ReadonlyMap<string, string>,
  selfId: string | null,
): string {
  if (view.over) return '';
  const name = (id: string) => (id === selfId ? 'You' : (names.get(id) ?? id));
  const lead = (id: string) => (id === selfId ? 'You lead' : `${name(id)} leads`);
  if (view.lastPlay) {
    const passers = view.passed
      .filter((id) => !view.finishedOrder.includes(id) && !view.knockedOut.includes(id))
      .sort((a, b) => (a === selfId ? -1 : b === selfId ? 1 : 0))
      .map(name);
    if (!passers.length) return '';
    const list =
      passers.length === 1
        ? passers[0]
        : `${passers.slice(0, -1).join(', ')} and ${passers.at(-1)}`;
    return `${list} passed.`;
  }
  const turn = view.currentTurn;
  if (!turn) return '';
  if (view.isFirstPlayOfGame)
    return `${lead(turn)} first. The opening play must include the 3 of spades.`;
  const last = view.earlierPlays.at(-1);
  if (!last) return `${lead(turn)} this hand.`;
  // Leader first: a long reason may be clipped on a narrow table.
  const cleared = `Pile cleared. ${lead(turn)} next`;
  if (last.player === turn) {
    const combo = formatComboName(last.comboKind, last.length).toLowerCase();
    return `${cleared}: everyone else passed on ${turn === selfId ? 'your' : 'their'} ${combo}.`;
  }
  if (view.finishedOrder.includes(last.player))
    return `${cleared}: ${last.player === selfId ? 'you' : name(last.player)} went out and everyone else passed.`;
  return `${cleared}.`;
}

/** Human-readable label for an instant-win deal condition. */
export function formatInstantWinReason(reason: InstantWinReason | null): string {
  switch (reason) {
    case 'six_pairs':
      return '6 pairs';
    case 'thirteen_straight':
      return '13-card straight (3 through 2)';
    case 'four_twos':
      return 'four 2s';
    case 'five_pair_run':
      return '5 consecutive pairs';
    case null:
      return 'instant win';
  }
}

function parseAllCards(ids: readonly CardId[]): Card[] | null {
  const cards: Card[] = [];
  for (const id of ids) {
    const parsed = parseCardId(id);
    if (!parsed) {
      return null;
    }
    cards.push(parsed);
  }
  return cards;
}

/**
 * Validates the player's currently selected card IDs against the ThirteenView using
 * @party-games/thirteen combo classification and beating rules.
 */
export function evaluatePlaySelection(
  view: ThirteenView,
  playerId: string,
  selectedIds: readonly string[],
): PlayEvaluation {
  if (view.over) {
    return { canPlay: false, action: null, combo: null, disabledReason: 'Game is over' };
  }
  if (view.finishedOrder.includes(playerId)) {
    return { canPlay: false, action: null, combo: null, disabledReason: 'You already finished' };
  }
  if (view.knockedOut.includes(playerId)) {
    return { canPlay: false, action: null, combo: null, disabledReason: 'You were knocked out' };
  }
  if (view.currentTurn !== playerId) {
    return { canPlay: false, action: null, combo: null, disabledReason: 'Wait for your turn' };
  }
  if (selectedIds.length === 0) {
    return { canPlay: false, action: null, combo: null, disabledReason: 'Select cards to play' };
  }

  const handSet = new Set(view.hand);
  const uniqueIds = new Set<string>();
  for (const id of selectedIds) {
    if (!handSet.has(id) || uniqueIds.has(id)) {
      return { canPlay: false, action: null, combo: null, disabledReason: 'Invalid selection' };
    }
    uniqueIds.add(id);
  }

  const parsed = parseAllCards(selectedIds);
  if (!parsed) {
    return { canPlay: false, action: null, combo: null, disabledReason: 'Invalid card' };
  }

  const suitOrder = DEFAULT_THIRTEEN_CONFIG.suitOrder;
  const combo = classifyCombo(parsed, suitOrder);
  if (!combo) {
    return {
      canPlay: false,
      action: null,
      combo: null,
      disabledReason:
        'Not a valid combo: try matching ranks, a run of 3+ (no 2s), or 3 or 4 pairs in a row',
    };
  }

  if (view.isFirstPlayOfGame && !uniqueIds.has(THREE_OF_SPADES)) {
    return {
      canPlay: false,
      action: null,
      combo,
      disabledReason: 'First play must include 3 of spades',
    };
  }

  if (view.lastPlay !== null) {
    if (
      view.passed.includes(playerId) &&
      combo.kind !== getTopBreakerKind(DEFAULT_THIRTEEN_CONFIG)
    ) {
      return {
        canPlay: false,
        action: null,
        combo,
        disabledReason: 'Passed players can only play 4 consecutive pairs',
      };
    }

    const prevCards = parseAllCards(view.lastPlay.cards);
    const prevCombo = prevCards ? classifyCombo(prevCards, suitOrder) : null;
    if (!prevCombo || !beats(combo, prevCombo, DEFAULT_THIRTEEN_CONFIG)) {
      let reason = 'Does not beat current play: invalid pile';
      if (prevCombo) {
        let target = formatComboName(prevCombo.kind, prevCombo.length).toLowerCase();
        if (prevCombo.cards.every((card) => card.rank === '2')) {
          if (prevCombo.kind === 'single') target = '2 or a chop';
          if (prevCombo.kind === 'pair') target = 'pair of 2s or a chop';
        }
        const ladder = DEFAULT_THIRTEEN_CONFIG.breakerRules.ladder;
        if (ladder.some((kind, index) => kind === prevCombo.kind && index < ladder.length - 1)) {
          target += ' or a stronger breaker';
        }
        if (prevCombo.kind === 'triple' && prevCombo.cards.every((card) => card.rank === '2')) {
          reason = 'Does not beat current play: nothing beats three 2s';
        } else if (
          (prevCombo.kind === 'single' || prevCombo.kind === 'pair') &&
          prevCombo.cards.every((card) => card.rank === '2') &&
          prevCombo.cards.some((card) => card.id === '2H')
        ) {
          reason = 'Does not beat current play: needs a chop';
        } else {
          reason = `Does not beat current play: needs a higher ${target}`;
        }
      }
      return { canPlay: false, action: null, combo, disabledReason: reason };
    }
  }

  return {
    canPlay: true,
    action: { type: 'play', cards: combo.cards.map((c) => c.id) },
    combo,
    disabledReason: null,
  };
}

/** Text for the existing play status, including optional beginner guidance. */
export function beginnerHint(
  view: ThirteenView,
  playerId: string,
  selectedIds: readonly string[],
  hintsEnabled: boolean,
  recommendPass: boolean,
): string | null {
  const active =
    hintsEnabled &&
    !view.over &&
    view.currentTurn === playerId &&
    !view.finishedOrder.includes(playerId) &&
    !view.knockedOut.includes(playerId);
  let chop: string | null = null;
  if (active && selectedIds.length === 0 && view.lastPlay) {
    const cards = parseAllCards(view.lastPlay.cards);
    const pile = cards ? classifyCombo(cards, DEFAULT_THIRTEEN_CONFIG.suitOrder) : null;
    if (
      pile &&
      (pile.kind === 'single' || pile.kind === 'pair') &&
      pile.cards.every((card) => card.rank === '2')
    ) {
      chop = view.passed.includes(playerId)
        ? 'Chop: 44 55 66 77'
        : pile.kind === 'single'
          ? 'Chop: 44 55 66 or four of a kind'
          : 'Chop: four of a kind or 44 55 66 77';
    }
  }
  if (active && recommendPass)
    return chop ? `Nothing can play, so pass. ${chop}` : 'Nothing in your hand can play, so pass';
  if (chop) return chop;
  return null;
}

/** Checks whether the local player can legally pass on the current trick. */
export function evaluatePass(view: ThirteenView, playerId: string): PassEvaluation {
  if (view.over) {
    return { canPass: false, disabledReason: 'Game is over' };
  }
  if (view.finishedOrder.includes(playerId)) {
    return { canPass: false, disabledReason: 'You already finished' };
  }
  if (view.knockedOut.includes(playerId)) {
    return { canPass: false, disabledReason: 'You were knocked out' };
  }
  if (view.currentTurn !== playerId) {
    return { canPass: false, disabledReason: 'Wait for your turn' };
  }
  if (view.lastPlay === null) {
    return { canPass: false, disabledReason: 'Trick leader cannot pass' };
  }
  return { canPass: true, disabledReason: null };
}

export const cardsLabel = (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`;

export function formatOrdinalRank(rank: number): string {
  if (rank === 1) return '1st';
  if (rank === 2) return '2nd';
  if (rank === 3) return '3rd';
  return `${rank}th`;
}

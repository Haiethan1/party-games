import {
  rngFor,
  type GamePlugin,
  type PlayerId,
  type SystemAction,
  type ValidationResult,
} from '@party-games/game-kit';
import {
  RANKS,
  THREE_OF_SPADES,
  compareCards,
  dealHands,
  parseCardId,
  sortCardIds,
  type Card,
  type CardId,
} from './cards.js';
import {
  MAX_LEGAL_ACTIONS,
  beats,
  calculateTwoPenalty,
  classifyCombo,
  detectInstantWin,
  enumerateLegalPlays,
  getTopBreakerKind,
  hasBeatingTopBreaker,
  isBreakerKind,
  type Combo,
  type ComboKind,
  type InstantWinReason,
} from './combos.js';
import { resolveConfig, type ResolvedThirteenConfig, type ThirteenConfig } from './config.js';
import { chooseBotAction } from './bot.js';

export const THIRTEEN_PLAYERS = 4;

// The owner ranked a straight above six pairs; where four 2s and the pair run sit is a placeholder.
const INSTANT_WIN_STRENGTH: Record<InstantWinReason, number> = {
  four_twos: 4,
  thirteen_straight: 3,
  five_pair_run: 2,
  six_pairs: 1,
};

/** The card that breaks a tie: the highest paired card, or the highest card of a straight. */
function topQualifyingCard(hand: readonly CardId[], reason: InstantWinReason): Card {
  const cards = hand.map((id) => parseCardId(id)!);
  const paired = cards.filter((c) => cards.filter((o) => o.rank === c.rank).length >= 2);
  // hand is sorted ascending, so the last is the highest.
  if (reason === 'thirteen_straight') return cards.at(-1)!;
  if (reason !== 'five_pair_run') return paired.at(-1)!;
  // Only the run counts: a side pair (2s can never be in it) must not decide.
  let run = 0;
  let top: Card['rank'] | undefined;
  for (const rank of RANKS) {
    run = rank !== '2' && paired.some((c) => c.rank === rank) ? run + 1 : 0;
    if (run >= 5) top = rank;
  }
  return paired.filter((c) => c.rank === top).at(-1)!;
}

export interface Transfer {
  readonly from: PlayerId;
  readonly to: PlayerId;
  readonly amount: number;
  readonly reason: 'breaker-on-2';
}

/** One movement of points in a finished hand; the list adds up to the hand's point deltas. */
export interface Payment {
  readonly from: PlayerId;
  readonly to: PlayerId;
  readonly amount: number;
  readonly reason: 'instant-win' | 'place' | 'knockout' | 'twos' | 'chop';
}

export interface PlayRecord {
  readonly player: PlayerId;
  readonly cards: CardId[];
  readonly comboKind: ComboKind;
  readonly length: number;
}

export type HistoryEntry =
  | { readonly type: 'pass'; readonly player: PlayerId }
  | (PlayRecord & {
      readonly type: 'play';
      readonly chop: boolean;
      /** Points this chop moved; absent with no 2 underneath, a chopped last card, or a re-chop. */
      readonly transfer?: Transfer;
    });

export interface ThirteenState {
  readonly players: PlayerId[];
  readonly seed: string;
  readonly config: ResolvedThirteenConfig;
  readonly hands: Record<PlayerId, CardId[]>;
  readonly currentTurn: PlayerId | null;
  readonly trickLeader: PlayerId | null;
  readonly lastPlay: PlayRecord | null;
  readonly trickPlayCount: number;
  /** Maps passed playerId -> trickPlayCount at which they last passed/declined. */
  readonly passedAtPlayCount: Record<PlayerId, number>;
  readonly finishedOrder: PlayerId[];
  readonly knockedOut: PlayerId[];
  readonly hasPlayed: Record<PlayerId, boolean>;
  readonly isFirstPlayOfGame: boolean;
  /** Players dealt an instant win, with why; empty otherwise. */
  readonly instantWins: Record<PlayerId, InstantWinReason>;
  readonly rankings: PlayerId[] | null;
  readonly transfers: Transfer[];
  readonly history: HistoryEntry[];
  /** What a chop on the current play costs: the trick's 2s plus a bonus per chop already beaten. */
  readonly chopStake: number;
  /** Whether the latest chop recorded a transfer, so that a chop on it replaces that transfer. */
  readonly chopDebtRecorded: boolean;
  readonly over: boolean;
}

export type ThirteenAction =
  | {
      type: 'play';
      cards: CardId[];
    }
  | {
      type: 'pass';
    };

export interface ThirteenView {
  readonly players: PlayerId[];
  readonly hand: CardId[];
  readonly handCounts: Record<PlayerId, number>;
  readonly currentTurn: PlayerId | null;
  readonly trickLeader: PlayerId | null;
  readonly lastPlay: PlayRecord | null;
  /** The plays of the trick still on the table, oldest first; empty when the next player leads. */
  readonly pile: PlayRecord[];
  /** This hand's plays from finished tricks, oldest first. Every card in both was played face up. */
  readonly earlierPlays: PlayRecord[];
  readonly passed: PlayerId[];
  readonly finishedOrder: PlayerId[];
  readonly knockedOut: PlayerId[];
  readonly hasPlayed: Record<PlayerId, boolean>;
  readonly isFirstPlayOfGame: boolean;
  /** Players dealt an instant win, with why; empty otherwise. */
  readonly instantWins: Record<PlayerId, InstantWinReason>;
  readonly rankings: PlayerId[] | null;
  readonly transfers: Transfer[];
  /** Every play and pass in order; empty until the game is over. */
  readonly history: HistoryEntry[];
  readonly pointDeltas: Record<PlayerId, number> | null;
  /** How the deltas were counted; empty until the game is over. */
  readonly payments: Payment[];
  readonly over: boolean;
}

function parseCards(cardIds: readonly CardId[]): Card[] | null {
  const cards: Card[] = [];
  for (const id of cardIds) {
    const parsed = parseCardId(id);
    if (!parsed) {
      return null;
    }
    cards.push(parsed);
  }
  return cards;
}

function comboFromPlayRecord(play: PlayRecord, config: ResolvedThirteenConfig): Combo {
  const cards = parseCards(play.cards);
  if (!cards) {
    throw new Error('Corrupt lastPlay card ids in state');
  }
  const combo = classifyCombo(cards, config.suitOrder);
  if (!combo) {
    throw new Error('Corrupt lastPlay combo in state');
  }
  return combo;
}

function isPlayerActive(state: ThirteenState, player: PlayerId): boolean {
  return !state.finishedOrder.includes(player) && !state.knockedOut.includes(player);
}

function nextActivePlayerAfter(
  players: readonly PlayerId[],
  finishedOrder: readonly PlayerId[],
  knockedOut: readonly PlayerId[],
  fromPlayer: PlayerId,
): PlayerId | null {
  const startIdx = players.indexOf(fromPlayer);
  if (startIdx === -1) {
    return null;
  }
  for (let step = 1; step <= players.length; step++) {
    const candidate = players[(startIdx + step) % players.length];
    if (
      candidate !== undefined &&
      !finishedOrder.includes(candidate) &&
      !knockedOut.includes(candidate)
    ) {
      return candidate;
    }
  }
  return null;
}

function validatePlayers(players: readonly PlayerId[]): void {
  if (players.length !== THIRTEEN_PLAYERS) {
    throw new RangeError(
      `thirteen requires exactly ${THIRTEEN_PLAYERS} players, got ${players.length}`,
    );
  }
  if (players.includes('system')) {
    throw new Error("Player id cannot be 'system'");
  }
  if (new Set(players).size !== players.length) {
    throw new Error('thirteen requires unique player ids');
  }
}

/**
 * Constructs an initial ThirteenState from explicit 13-card hands per seat.
 * Exported for deterministic unit tests (e.g., instant win, knock-out, breakers)
 * without relying on RNG seed hunting.
 */
export function initThirteenFromHands(
  handsBySeat: readonly [CardId[], CardId[], CardId[], CardId[]],
  config?: ThirteenConfig,
  players: readonly PlayerId[] = ['p1', 'p2', 'p3', 'p4'],
  seed = 'test-hands',
): ThirteenState {
  validatePlayers(players);
  const resolved = resolveConfig(config);

  const allSeen = new Set<CardId>();
  const hands: Record<PlayerId, CardId[]> = {};
  const hasPlayed: Record<PlayerId, boolean> = {};

  for (let i = 0; i < THIRTEEN_PLAYERS; i++) {
    const player = players[i] as PlayerId;
    const rawHand = handsBySeat[i];
    if (!rawHand || rawHand.length !== 13) {
      throw new RangeError(`Seat ${i} (${player}) must have 13 cards`);
    }
    for (const id of rawHand) {
      if (!parseCardId(id)) {
        throw new Error(`Invalid card id ${id} in seat ${i}`);
      }
      if (allSeen.has(id)) {
        throw new Error(`Duplicate card id ${id} across hands`);
      }
      allSeen.add(id);
    }
    hands[player] = sortCardIds(rawHand, resolved.suitOrder);
    hasPlayed[player] = false;
  }

  const instantWins: Record<PlayerId, InstantWinReason> = {};
  for (const player of players) {
    const reason = detectInstantWin(hands[player] ?? []);
    if (reason !== null) {
      instantWins[player] = reason;
    }
  }
  // Strongest first: the first winner takes first place and leads the next game.
  const best = (p: PlayerId): Card => topQualifyingCard(hands[p] ?? [], instantWins[p]!);
  const winners = players
    .filter((p) => instantWins[p] !== undefined)
    .sort(
      (a, b) =>
        INSTANT_WIN_STRENGTH[instantWins[b]!] - INSTANT_WIN_STRENGTH[instantWins[a]!] ||
        compareCards(best(b), best(a), resolved.suitOrder),
    );
  if (winners.length > 0) {
    return {
      players: [...players],
      seed,
      config: resolved,
      hands,
      currentTurn: null,
      trickLeader: null,
      lastPlay: null,
      trickPlayCount: 0,
      passedAtPlayCount: {},
      finishedOrder: winners,
      knockedOut: [],
      hasPlayed,
      isFirstPlayOfGame: true,
      instantWins,
      rankings: [...winners, ...players.filter((p) => instantWins[p] === undefined)],
      transfers: [],
      history: [],
      chopStake: 0,
      chopDebtRecorded: false,
      over: true,
    };
  }

  const leader = players.find((p) => p === resolved.leader);
  const starter = leader ?? players.find((p) => (hands[p] ?? []).includes(THREE_OF_SPADES));
  if (!starter) {
    throw new Error(`No player holds ${THREE_OF_SPADES}`);
  }

  return {
    players: [...players],
    seed,
    config: resolved,
    hands,
    currentTurn: starter,
    trickLeader: starter,
    lastPlay: null,
    trickPlayCount: 0,
    passedAtPlayCount: {},
    finishedOrder: [],
    knockedOut: [],
    hasPlayed,
    // The 3S opening rule only applies when nobody carried the lead over.
    isFirstPlayOfGame: leader === undefined,
    instantWins: {},
    rankings: null,
    transfers: [],
    history: [],
    chopStake: 0,
    chopDebtRecorded: false,
    over: false,
  };
}

function validatePlayCards(
  state: ThirteenState,
  actor: PlayerId,
  rawCards: unknown,
): { ok: true; combo: Combo } | { ok: false; reason: string } {
  if (!Array.isArray(rawCards) || rawCards.length === 0) {
    return { ok: false, reason: 'Play must contain at least one card' };
  }
  const cardIds: CardId[] = [];
  const seen = new Set<string>();
  for (const item of rawCards) {
    if (typeof item !== 'string') {
      return { ok: false, reason: 'Card ids must be strings' };
    }
    if (seen.has(item)) {
      return { ok: false, reason: 'Duplicate card id in play' };
    }
    seen.add(item);
    cardIds.push(item);
  }

  const hand = state.hands[actor] ?? [];
  const handSet = new Set(hand);
  for (const id of cardIds) {
    if (!handSet.has(id)) {
      return { ok: false, reason: `Card ${id} is not in player's hand` };
    }
  }

  const parsed = parseCards(cardIds);
  if (!parsed) {
    return { ok: false, reason: 'Invalid card id' };
  }
  const combo = classifyCombo(parsed, state.config.suitOrder);
  if (!combo) {
    return { ok: false, reason: 'Invalid card combination' };
  }

  if (state.isFirstPlayOfGame && !cardIds.includes(THREE_OF_SPADES)) {
    return { ok: false, reason: `First play must include ${THREE_OF_SPADES}` };
  }

  if (state.lastPlay !== null) {
    const hasPassed = state.passedAtPlayCount[actor] !== undefined;
    if (hasPassed && combo.kind !== getTopBreakerKind(state.config)) {
      return { ok: false, reason: 'Passed player can only play the top breaker' };
    }
    const prevCombo = comboFromPlayRecord(state.lastPlay, state.config);
    if (!beats(combo, prevCombo, state.config)) {
      return { ok: false, reason: 'Play does not beat the current trick play' };
    }
  }

  return { ok: true, combo };
}

function validateAction(
  state: ThirteenState,
  action: ThirteenAction | SystemAction,
  actor: PlayerId | 'system',
): ValidationResult {
  if (state.over) {
    return { ok: false, reason: 'Game is already over' };
  }
  if (action === null || typeof action !== 'object') {
    return { ok: false, reason: 'Malformed action' };
  }

  if (actor === 'system') {
    if (action.type !== 'system/timeout') {
      return { ok: false, reason: `Unsupported system action: ${String(action.type)}` };
    }
    if (
      'player' in action &&
      action.player !== undefined &&
      (typeof action.player !== 'string' || action.player !== state.currentTurn)
    ) {
      return { ok: false, reason: 'Timeout player does not match current turn' };
    }
    return { ok: true };
  }

  if (!state.players.includes(actor)) {
    return { ok: false, reason: 'Unknown actor' };
  }
  if (actor !== state.currentTurn) {
    return { ok: false, reason: 'Not your turn' };
  }

  if (action.type === 'pass') {
    if (state.lastPlay === null) {
      return { ok: false, reason: 'Trick leader cannot pass' };
    }
    return { ok: true };
  }

  if (action.type === 'play') {
    const result = validatePlayCards(state, actor, (action as { cards?: unknown }).cards);
    return result.ok ? { ok: true } : result;
  }

  return { ok: false, reason: `Unsupported action: ${String(action.type)}` };
}

function resolveTurnAfterAction(
  players: readonly PlayerId[],
  hands: Record<PlayerId, CardId[]>,
  config: ResolvedThirteenConfig,
  lastPlay: PlayRecord,
  trickPlayCount: number,
  passedAtPlayCount: Record<PlayerId, number>,
  finishedOrder: readonly PlayerId[],
  knockedOut: readonly PlayerId[],
  actor: PlayerId,
): {
  currentTurn: PlayerId;
  trickLeader: PlayerId;
  lastPlay: PlayRecord | null;
  trickPlayCount: number;
  passedAtPlayCount: Record<PlayerId, number>;
} {
  const actorIdx = players.indexOf(actor);
  const prevCombo = comboFromPlayRecord(lastPlay, config);

  for (let step = 1; step <= players.length; step++) {
    const candidate = players[(actorIdx + step) % players.length] as PlayerId;

    if (candidate === lastPlay.player) {
      // Everyone else has passed or cannot play; trick resets.
      const winnerActive = !finishedOrder.includes(candidate) && !knockedOut.includes(candidate);
      const nextLeader = winnerActive
        ? candidate
        : nextActivePlayerAfter(players, finishedOrder, knockedOut, candidate);
      if (!nextLeader) {
        throw new Error('No active player found to lead next trick');
      }
      return {
        currentTurn: nextLeader,
        trickLeader: nextLeader,
        lastPlay: null,
        trickPlayCount: 0,
        passedAtPlayCount: {},
      };
    }

    if (finishedOrder.includes(candidate) || knockedOut.includes(candidate)) {
      continue;
    }

    const passedAt = passedAtPlayCount[candidate];
    if (passedAt === undefined) {
      return {
        currentTurn: candidate,
        trickLeader: lastPlay.player,
        lastPlay,
        trickPlayCount,
        passedAtPlayCount,
      };
    }

    if (passedAt < trickPlayCount) {
      const candidateHand = hands[candidate] ?? [];
      if (hasBeatingTopBreaker(candidateHand, prevCombo, config)) {
        return {
          currentTurn: candidate,
          trickLeader: lastPlay.player,
          lastPlay,
          trickPlayCount,
          passedAtPlayCount,
        };
      }
    }
  }

  throw new Error('Failed to resolve next turn');
}

function applyPlayerAction(
  state: ThirteenState,
  action: ThirteenAction,
  actor: PlayerId,
): ThirteenState {
  if (action.type === 'pass') {
    const nextPassed: Record<PlayerId, number> = {
      ...state.passedAtPlayCount,
      [actor]: state.trickPlayCount,
    };
    const lastPlay = state.lastPlay;
    if (!lastPlay) {
      throw new Error('Cannot pass without a current trick play');
    }

    const turnResolution = resolveTurnAfterAction(
      state.players,
      state.hands,
      state.config,
      lastPlay,
      state.trickPlayCount,
      nextPassed,
      state.finishedOrder,
      state.knockedOut,
      actor,
    );

    return {
      ...state,
      hands: { ...state.hands },
      hasPlayed: { ...state.hasPlayed },
      finishedOrder: [...state.finishedOrder],
      knockedOut: [...state.knockedOut],
      transfers: [...state.transfers],
      history: [...state.history, { type: 'pass', player: actor }],
      currentTurn: turnResolution.currentTurn,
      trickLeader: turnResolution.trickLeader,
      lastPlay: turnResolution.lastPlay,
      trickPlayCount: turnResolution.trickPlayCount,
      passedAtPlayCount: turnResolution.passedAtPlayCount,
    };
  }

  // Play action
  const validation = validatePlayCards(state, actor, action.cards);
  if (!validation.ok) {
    throw new Error(validation.reason);
  }
  const combo = validation.combo;
  const playedSet = new Set(combo.cards.map((c) => c.id));
  const actorRemaining = (state.hands[actor] ?? []).filter((id) => !playedSet.has(id));

  const nextHands: Record<PlayerId, CardId[]> = {
    ...state.hands,
    [actor]: actorRemaining,
  };
  const nextHasPlayed: Record<PlayerId, boolean> = {
    ...state.hasPlayed,
    [actor]: true,
  };

  // Chopping a 2 pays at once; chopping that chop moves the debt up to the chopped player.
  const nextTransfers: Transfer[] = [...state.transfers];
  let chopStake = state.lastPlay === null ? 0 : state.chopStake;
  let chopDebtRecorded = false;
  const chop = isBreakerKind(combo.kind) && state.lastPlay !== null;
  let transfer: Transfer | undefined;
  const nextHistory: HistoryEntry[] = [...state.history];
  if (!isBreakerKind(combo.kind)) {
    chopStake += calculateTwoPenalty(combo.cards, state.config.penalties);
  } else if (state.lastPlay !== null && chopStake > 0) {
    const chopOnChop = isBreakerKind(comboFromPlayRecord(state.lastPlay, state.config).kind);
    if (chopOnChop) chopStake += state.config.chopBonus[combo.kind];
    // Going out on the chopped play costs nothing.
    if ((state.hands[state.lastPlay.player] ?? []).length > 0) {
      // The debt being replaced is always the latest transfer: nothing else records between chops.
      if (chopOnChop && state.chopDebtRecorded) {
        nextTransfers.pop();
        const i = nextHistory.map((e) => e.type === 'play' && !!e.transfer).lastIndexOf(true);
        const replaced = { ...nextHistory[i] } as { transfer?: Transfer };
        delete replaced.transfer;
        nextHistory[i] = replaced as HistoryEntry;
      }
      transfer = {
        from: state.lastPlay.player,
        to: actor,
        amount: chopStake,
        reason: 'breaker-on-2',
      };
      nextTransfers.push(transfer);
      chopDebtRecorded = true;
    }
  }
  nextHistory.push({
    type: 'play',
    player: actor,
    cards: combo.cards.map((c) => c.id),
    comboKind: combo.kind,
    length: combo.length,
    chop,
    ...(transfer && { transfer }),
  });

  const nextFinishedOrder = [...state.finishedOrder];
  const nextKnockedOut = [...state.knockedOut];

  if (actorRemaining.length === 0) {
    const isFirstWinner = nextFinishedOrder.length === 0;
    nextFinishedOrder.push(actor);
    if (isFirstWinner) {
      // Any opponent who has not played a single card yet is knocked out (in seat order).
      for (const p of state.players) {
        if (p !== actor && !nextHasPlayed[p]) {
          nextKnockedOut.push(p);
        }
      }
    }
  }

  // Check remaining active players.
  const activePlayers = state.players.filter(
    (p) => !nextFinishedOrder.includes(p) && !nextKnockedOut.includes(p),
  );

  if (activePlayers.length <= 1) {
    if (activePlayers.length === 1 && activePlayers[0] !== undefined) {
      nextFinishedOrder.push(activePlayers[0]);
    }
    const rankings = [...nextFinishedOrder, ...nextKnockedOut];
    return {
      ...state,
      hands: nextHands,
      hasPlayed: nextHasPlayed,
      finishedOrder: nextFinishedOrder,
      knockedOut: nextKnockedOut,
      transfers: nextTransfers,
      history: nextHistory,
      chopStake,
      chopDebtRecorded,
      currentTurn: null,
      trickLeader: null,
      lastPlay: {
        player: actor,
        cards: combo.cards.map((c) => c.id),
        comboKind: combo.kind,
        length: combo.length,
      },
      trickPlayCount: state.trickPlayCount + 1,
      passedAtPlayCount: {},
      isFirstPlayOfGame: false,
      rankings,
      over: true,
    };
  }

  const nextLastPlay: PlayRecord = {
    player: actor,
    cards: combo.cards.map((c) => c.id),
    comboKind: combo.kind,
    length: combo.length,
  };
  const nextTrickPlayCount = state.trickPlayCount + 1;
  // If actor previously passed and re-entered via top breaker, clear their pass status.
  const nextPassed: Record<PlayerId, number> = { ...state.passedAtPlayCount };
  delete nextPassed[actor];

  const turnResolution = resolveTurnAfterAction(
    state.players,
    nextHands,
    state.config,
    nextLastPlay,
    nextTrickPlayCount,
    nextPassed,
    nextFinishedOrder,
    nextKnockedOut,
    actor,
  );

  return {
    ...state,
    hands: nextHands,
    hasPlayed: nextHasPlayed,
    finishedOrder: nextFinishedOrder,
    knockedOut: nextKnockedOut,
    transfers: nextTransfers,
    history: nextHistory,
    chopStake,
    chopDebtRecorded,
    currentTurn: turnResolution.currentTurn,
    trickLeader: turnResolution.trickLeader,
    lastPlay: turnResolution.lastPlay,
    trickPlayCount: turnResolution.trickPlayCount,
    passedAtPlayCount: turnResolution.passedAtPlayCount,
    isFirstPlayOfGame: false,
  };
}

function timeoutActionForCurrentTurn(state: ThirteenState): ThirteenAction {
  const actor = state.currentTurn;
  if (!actor) {
    throw new Error('No current turn for timeout');
  }
  if (state.lastPlay !== null) {
    return { type: 'pass' };
  }
  const hand = state.hands[actor] ?? [];
  const mustInclude = state.isFirstPlayOfGame ? THREE_OF_SPADES : undefined;
  const lowestPlays = enumerateLegalPlays(hand, null, state.config, {
    mustIncludeCard: mustInclude,
    limit: 1,
  });
  const lowest = lowestPlays[0];
  if (!lowest) {
    throw new Error(`No legal lead play for ${actor}`);
  }
  return { type: 'play', cards: lowest.cards.map((c) => c.id) };
}

function paymentsFor(state: ThirteenState): Payment[] {
  if (!state.over) {
    throw new Error('Cannot settle before terminal state');
  }

  const payments: Payment[] = [];
  const pay = (from: PlayerId, to: PlayerId, amount: number, reason: Payment['reason']): void => {
    if (amount === 0 || from === to) {
      return;
    }
    payments.push({ from, to, amount, reason });
  };

  // Instant win: every non-winner pays each winner. Winners paying each other would cancel out.
  const winners = Object.keys(state.instantWins);
  if (winners.length > 0) {
    for (const winner of winners) {
      for (const p of state.players) {
        if (state.instantWins[p] === undefined) {
          pay(p, winner, state.config.instantWinPerOpponent, 'instant-win');
        }
      }
    }
    return payments;
  }

  const rankings = state.rankings ?? [...state.finishedOrder, ...state.knockedOut];
  const first = rankings[0];
  const second = rankings[1];
  const third = rankings[2];
  const fourth = rankings[3];
  if (!first || !second || !third || !fourth) {
    throw new Error('Incomplete rankings at terminal state');
  }

  const koSet = new Set(state.knockedOut);

  if (koSet.size === 0) {
    pay(fourth, first, state.config.basePayouts.fourthToFirst, 'place');
    pay(third, second, state.config.basePayouts.thirdToSecond, 'place');
  } else {
    for (const koPlayer of state.knockedOut) {
      pay(
        koPlayer,
        first,
        state.config.basePayouts.fourthToFirst * state.config.knockoutMultiplier,
        'knockout',
      );
    }
    // If only 1 player was knocked out, 2nd and 3rd played out normally.
    if (koSet.size === 1) {
      pay(third, second, state.config.basePayouts.thirdToSecond, 'place');
    }
  }

  // Held 2s go to whoever beat the holder.
  const payHeldTwos = (from: PlayerId, to: PlayerId): void => {
    const cards = parseCards(state.hands[from] ?? []);
    if (cards) {
      pay(from, to, calculateTwoPenalty(cards, state.config.penalties), 'twos');
    }
  };
  for (const p of state.knockedOut) {
    payHeldTwos(p, first);
  }
  // The last card holder pays the last player out; with 2+ knock-outs they pay nothing.
  const lastHolder = state.finishedOrder.at(-1);
  const beater = state.finishedOrder.at(-2);
  if (koSet.size < 2 && lastHolder && beater) {
    payHeldTwos(lastHolder, beater);
  }

  // Fold running breaker-on-2 transfers into final settlement.
  for (const t of state.transfers) {
    pay(t.from, t.to, t.amount, 'chop');
  }

  return payments;
}

function settleThirteenState(state: ThirteenState): Record<PlayerId, number> {
  const deltas: Record<PlayerId, number> = {};
  for (const p of state.players) {
    deltas[p] = 0;
  }
  for (const { from, to, amount } of paymentsFor(state)) {
    deltas[from] = (deltas[from] ?? 0) - amount;
    deltas[to] = (deltas[to] ?? 0) + amount;
  }
  return deltas;
}

export const thirteen: GamePlugin<
  ThirteenState,
  ThirteenAction,
  ThirteenView,
  ThirteenConfig | undefined
> = {
  id: 'thirteen',
  turnTimeout: true,
  firstTurnExtraMs: 15_000,
  minPlayers: THIRTEEN_PLAYERS,
  maxPlayers: THIRTEEN_PLAYERS,

  validateConfig(config) {
    // RoomManager has already checked this is a plain object. The web client assumes default rules.
    const keys = Object.keys(config as object);
    if (keys.length > 0) {
      throw new RangeError(`thirteen does not accept config keys: ${keys.join(', ')}`);
    }
  },

  init(seed, config, players) {
    validatePlayers(players);
    const resolved = resolveConfig(config);
    const hands = dealHands(rngFor(seed, 0), resolved.suitOrder);
    return initThirteenFromHands(hands, config, players, seed);
  },

  validate(state, action, actor) {
    return validateAction(state, action, actor);
  },

  apply(state, action, actor) {
    const verdict = validateAction(state, action, actor);
    if (!verdict.ok) {
      throw new Error(verdict.reason);
    }

    if (actor === 'system') {
      const current = state.currentTurn;
      if (!current) {
        throw new Error('Cannot apply timeout without active turn');
      }
      return applyPlayerAction(state, timeoutActionForCurrentTurn(state), current);
    }

    return applyPlayerAction(state, action as ThirteenAction, actor);
  },

  legalActions(state, actor) {
    if (state.over || actor !== state.currentTurn || !isPlayerActive(state, actor)) {
      return [];
    }

    const hand = state.hands[actor] ?? [];
    const prevCombo =
      state.lastPlay !== null ? comboFromPlayRecord(state.lastPlay, state.config) : null;
    const canPass = prevCombo !== null;
    const playLimit = canPass ? MAX_LEGAL_ACTIONS - 1 : MAX_LEGAL_ACTIONS;
    const onlyTopBreaker = prevCombo !== null && state.passedAtPlayCount[actor] !== undefined;

    const plays = enumerateLegalPlays(hand, prevCombo, state.config, {
      mustIncludeCard: state.isFirstPlayOfGame ? THREE_OF_SPADES : undefined,
      onlyTopBreaker,
      limit: playLimit,
    });

    const actions: ThirteenAction[] = plays.map((combo) => ({
      type: 'play',
      cards: combo.cards.map((c) => c.id),
    }));

    if (canPass) {
      actions.push({ type: 'pass' });
    }

    return actions;
  },

  isTerminal(state) {
    return state.over;
  },

  viewFor(state, player) {
    const handCounts: Record<PlayerId, number> = {};
    for (const p of state.players) {
      handCounts[p] = (state.hands[p] ?? []).length;
    }

    const hand = state.players.includes(player) ? [...(state.hands[player] ?? [])] : [];

    // Copied field by field: history entries also carry chop and transfer details.
    const plays = state.history.flatMap((e) =>
      e.type === 'play'
        ? [{ player: e.player, cards: [...e.cards], comboKind: e.comboKind, length: e.length }]
        : [],
    );
    // Not slice(-trickPlayCount): a count of 0 would take every play.
    const trickStart = plays.length - state.trickPlayCount;

    return {
      players: [...state.players],
      hand,
      handCounts,
      currentTurn: state.currentTurn,
      trickLeader: state.trickLeader,
      lastPlay: state.lastPlay ? { ...state.lastPlay, cards: [...state.lastPlay.cards] } : null,
      pile: plays.slice(trickStart),
      earlierPlays: plays.slice(0, trickStart),
      passed: Object.keys(state.passedAtPlayCount),
      finishedOrder: [...state.finishedOrder],
      knockedOut: [...state.knockedOut],
      hasPlayed: { ...state.hasPlayed },
      isFirstPlayOfGame: state.isFirstPlayOfGame,
      instantWins: { ...state.instantWins },
      rankings: state.rankings ? [...state.rankings] : null,
      transfers: state.transfers.map((t) => ({ ...t })),
      history: state.over
        ? state.history.map((e) =>
            e.type === 'pass'
              ? { ...e }
              : {
                  ...e,
                  cards: [...e.cards],
                  ...(e.transfer && { transfer: { ...e.transfer } }),
                },
          )
        : [],
      pointDeltas: state.over ? settleThirteenState(state) : null,
      payments: state.over ? paymentsFor(state) : [],
      over: state.over,
    };
  },

  winnerOf: (state: ThirteenState) => state.rankings?.[0],
  settle(state) {
    return settleThirteenState(state);
  },

  secretsOf(state, player) {
    if (!state.players.includes(player)) {
      return [];
    }
    return [...(state.hands[player] ?? [])];
  },

  bot(view, legalActions, rng, difficulty) {
    return chooseBotAction(view, legalActions, rng.int, difficulty);
  },
};

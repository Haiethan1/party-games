import { isBreakerKind, parseCardId, type ThirteenView } from '@party-games/thirteen';
import { formatCardLabel, type ToastVariant } from '@party-games/ui-kit';
import { explainTableState, formatComboName } from './logic.js';
import type { Cue } from '../games/types.js';

export function detectCues(
  prev: ThirteenView | null,
  next: ThirteenView,
  selfId: string | null,
  sawLobby = false,
): Cue[] {
  const cues: Cue[] = [];
  const allowFresh = Boolean(prev) || sawLobby;
  const deal =
    allowFresh &&
    !next.over &&
    !next.lastPlay &&
    Object.values(next.handCounts).length > 0 &&
    Object.values(next.handCounts).every((count) => count === 13) &&
    (!prev || prev.over);
  if (deal) cues.push('deal');
  if (prev && !deal && !prev.over) {
    const total = (view: ThirteenView) =>
      Object.values(view.handCounts).reduce((sum, n) => sum + n, 0);
    const played = total(next) < total(prev);
    const chopped =
      JSON.stringify(prev.transfers) !== JSON.stringify(next.transfers) ||
      (played && !!prev.lastPlay && !!next.lastPlay && isBreakerKind(next.lastPlay.comboKind));
    if (chopped) cues.push('chop');
    else if (played) cues.push('play');
    else if (
      total(next) === total(prev) &&
      prev.lastPlay &&
      (!next.lastPlay || prev.currentTurn !== next.currentTurn)
    )
      cues.push('pass');
    if (next.over) cues.push('win');
  }
  if (!prev && sawLobby && next.over) cues.push('win');
  if (
    allowFresh &&
    selfId &&
    !next.over &&
    next.currentTurn !== null &&
    (deal || !prev || prev.over || prev.currentTurn !== next.currentTurn)
  )
    cues.push(next.currentTurn === selfId ? 'turn' : 'otherTurn');
  return cues;
}

/** Identifies the player who cleared the trick when the update is unambiguous. */
export function detectPileTaker(prev: ThirteenView | null, next: ThirteenView): string | null {
  if (!prev || prev.over || next.over || next.lastPlay) return null;
  if (Object.entries(next.handCounts).some(([id, count]) => count > (prev.handCounts[id] ?? 0)))
    return null;
  const actor = prev.currentTurn;
  const dropped = Object.keys(prev.handCounts).filter(
    (id) => (next.handCounts[id] ?? 0) < (prev.handCounts[id] ?? 0),
  );
  if (dropped.some((id) => id !== actor)) return null;
  const taker = actor && dropped.includes(actor) ? actor : prev.lastPlay?.player;
  if (!taker) return null;
  if (
    !next.finishedOrder.includes(taker) &&
    !next.knockedOut.includes(taker) &&
    next.trickLeader !== taker
  )
    return null;
  return taker;
}

export function announceThirteen(
  prev: ThirteenView | null,
  next: ThirteenView,
  names: ReadonlyMap<string, string>,
  selfId: string | null,
): string | undefined {
  const name = (id: string) => (id === selfId ? 'You' : (names.get(id) ?? id));
  const messages: string[] = [];
  const deal =
    !next.over &&
    !next.lastPlay &&
    Object.values(next.handCounts).length > 0 &&
    Object.values(next.handCounts).every((count) => count === 13) &&
    (!prev || prev.over || JSON.stringify(prev.hand) !== JSON.stringify(next.hand));
  if (deal) messages.push('New hand.');
  // A play that ends the trick at once is already gone from the view; only the counts show it.
  let endedTrick = false;
  if (prev && !deal && !prev.over) {
    const actor = prev.currentTurn;
    const dropped = actor ? (prev.handCounts[actor] ?? 0) - (next.handCounts[actor] ?? 0) : 0;
    if (next.lastPlay && JSON.stringify(next.lastPlay) !== JSON.stringify(prev.lastPlay)) {
      const play = next.lastPlay;
      const cards = play.cards
        .map((id) => {
          const card = parseCardId(id);
          return card ? formatCardLabel(card) : id;
        })
        .join(', ');
      messages.push(
        `${name(play.player)} played ${formatComboName(play.comboKind, play.length)}: ${cards}.`,
      );
    } else if (actor && !next.lastPlay && dropped > 0) {
      endedTrick = true;
      messages.push(`${name(actor)} played ${dropped} ${dropped === 1 ? 'card' : 'cards'}.`);
    } else if (detectCues(prev, next, selfId).includes('pass') && prev.currentTurn) {
      messages.push(`${name(prev.currentTurn)} passed.`);
    }
    next.finishedOrder.slice(prev.finishedOrder.length).forEach((id, index) => {
      const rank = prev.finishedOrder.length + index + 1;
      const suffix =
        rank % 100 >= 11 && rank % 100 <= 13
          ? 'th'
          : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[rank % 10] ?? 'th');
      messages.push(`${name(id)} finished ${rank}${suffix}.`);
    });
  }
  if (next.over && (!prev || !prev.over)) {
    const instant = Object.keys(next.instantWins);
    const winners = instant.length
      ? instant
      : [next.rankings?.[0] ?? next.finishedOrder[0] ?? next.players[0]].filter(
          (id): id is string => !!id,
        );
    if (winners.length) {
      const winnerNames = winners.map(name).join(' and ');
      const verb = winners.length > 1 || winners[0] === selfId ? 'win' : 'wins';
      messages.push(`${winnerNames} ${verb}${instant.length ? ' immediately' : ''}.`);
    }
  } else if (
    !next.over &&
    !next.lastPlay &&
    (!prev || prev.lastPlay || endedTrick || deal || prev.over)
  ) {
    const explanation = explainTableState(next, names, selfId);
    if (explanation) messages.push(explanation);
  } else if (
    !next.over &&
    next.currentTurn &&
    (deal || endedTrick || !prev || prev.over || prev.currentTurn !== next.currentTurn)
  ) {
    messages.push(next.currentTurn === selfId ? 'Your turn.' : `${name(next.currentTurn)}'s turn.`);
  }
  return messages.length ? messages.join(' ') : undefined;
}

export interface ThirteenToastNotice {
  readonly title: string;
  readonly description?: string;
  readonly variant: ToastVariant;
}

function formatBrokenTwos(cardIds: readonly string[]): string {
  const labels: string[] = [];
  for (const id of cardIds) {
    const parsed = parseCardId(id);
    if (parsed && parsed.rank === '2') {
      labels.push(formatCardLabel(parsed));
    }
  }
  if (labels.length === 0) {
    return '2';
  }
  return labels.join(', ');
}

/** Detects newly played breaker events (especially breaker-on-2 transfers) for toast notifications. */
export function detectBreakerToast(
  prevView: ThirteenView | null,
  nextView: ThirteenView,
  playerNames: ReadonlyMap<string, string>,
): ThirteenToastNotice | null {
  if (!prevView) {
    return null;
  }

  // A chop-on-chop replaces the last transfer instead of adding one.
  if (JSON.stringify(nextView.transfers) !== JSON.stringify(prevView.transfers)) {
    const transfer = nextView.transfers[nextView.transfers.length - 1];
    if (transfer) {
      const brokenCards = prevView.lastPlay ? formatBrokenTwos(prevView.lastPlay.cards) : '2';
      const breakerName = playerNames.get(transfer.to) ?? 'Someone';
      const victimName = playerNames.get(transfer.from) ?? 'Opponent';
      return {
        title: `Breaker! ${brokenCards} broken`,
        description: `${breakerName} broke ${victimName} (+${transfer.amount} pts)`,
        variant: 'success',
      };
    }
  }

  const nextPlay = nextView.lastPlay;
  if (!nextPlay || !isBreakerKind(nextPlay.comboKind)) {
    return null;
  }

  const prevPlay = prevView.lastPlay;
  const playChanged =
    !prevPlay ||
    prevPlay.player !== nextPlay.player ||
    prevPlay.cards.join(',') !== nextPlay.cards.join(',');

  if (!playChanged) {
    return null;
  }

  const breakerName = playerNames.get(nextPlay.player) ?? 'Someone';
  return {
    title: `Breaker! ${breakerName} played ${formatComboName(nextPlay.comboKind, nextPlay.length)}`,
    variant: 'success',
  };
}

/** Detects newly knocked-out players when 1st place finishes before they play a card. */
export function detectKnockoutToast(
  prevView: ThirteenView | null,
  nextView: ThirteenView,
  playerNames: ReadonlyMap<string, string>,
): ThirteenToastNotice | null {
  if (!prevView || nextView.knockedOut.length <= prevView.knockedOut.length) {
    return null;
  }
  const prevSet = new Set(prevView.knockedOut);
  const newlyKnockedOut = nextView.knockedOut.filter((id) => !prevSet.has(id));
  if (newlyKnockedOut.length === 0) {
    return null;
  }
  const names = newlyKnockedOut.map((id) => playerNames.get(id) ?? id);
  return {
    title: `Knock-out! ${names.join(', ')} knocked out`,
    description: 'Pays the knock-out amount plus any held 2s',
    variant: 'danger',
  };
}

import { isBreakerKind, parseCardId, type ThirteenView } from '@party-games/thirteen';
import { formatCardLabel, type ToastVariant } from '@party-games/ui-kit';
import { formatComboName } from './logic.js';
import type { Cue } from '../games/types.js';

export function detectCues(
  prev: ThirteenView | null,
  next: ThirteenView,
  selfId: string | null,
): Cue[] {
  const cues: Cue[] = [];
  const deal =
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
  if (
    selfId &&
    !next.over &&
    next.currentTurn === selfId &&
    (!prev || prev.over || prev.currentTurn !== selfId)
  )
    cues.push('turn');
  return cues;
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

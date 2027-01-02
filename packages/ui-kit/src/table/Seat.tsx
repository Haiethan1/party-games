import { FullName } from '../FullName.js';
import type { HTMLAttributes } from 'react';
import { Badge } from '../Badge.js';
import { CardsStackIcon } from '../icons.js';

export interface SeatProps extends HTMLAttributes<HTMLDivElement> {
  name: string;
  avatar?: string | undefined;
  cardCount: number;
  isActiveTurn?: boolean;
  isDealer?: boolean;
  isSelf?: boolean;
  isBot?: boolean | undefined;
  connected?: boolean;
  passed?: boolean;
  rank?: number | undefined;
  knockedOut?: boolean | undefined;
  compact?: boolean | undefined;
  score?: number;
}

function formatOrdinalRank(rank: number): string {
  if (rank === 1) return '1st';
  if (rank === 2) return '2nd';
  if (rank === 3) return '3rd';
  return `${rank}th`;
}

/** Table seat card showing player name, connection status, card count, active turn highlight, and dealer chip. */
export function Seat({
  name,
  avatar,
  cardCount,
  isActiveTurn = false,
  isDealer = false,
  isSelf = false,
  isBot = false,
  connected = true,
  passed = false,
  rank,
  knockedOut = false,
  compact = false,
  score,
  className = '',
  ...props
}: SeatProps) {
  const cardLabel = `${cardCount} ${cardCount === 1 ? 'card' : 'cards'}`;

  return (
    <div
      data-testid="player-seat"
      data-active-turn={isActiveTurn ? 'true' : 'false'}
      aria-current={isActiveTurn ? 'step' : undefined}
      className={[
        'flex min-w-0 flex-col rounded-[14px] border transition-all duration-150',
        compact ? 'gap-1.5 px-2.5 py-2 sm:px-3.5 sm:py-2.5' : 'gap-2 px-3.5 py-2.5',
        isActiveTurn
          ? 'border-(--pg-accent) bg-(--pg-seat-surface) shadow-(--pg-shadow-seat-selected)'
          : isSelf
            ? 'border-(--pg-primary)/45 bg-(--pg-score-surface)'
            : 'border-(--pg-border) bg-(--pg-surface-1)',
        !connected ? 'opacity-65' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            role="img"
            aria-label={connected ? 'Connected' : 'Disconnected'}
            title={connected ? 'Connected' : 'Disconnected'}
            className={[
              'h-2.5 w-2.5 shrink-0 rounded-full',
              connected ? 'bg-(--pg-success)' : 'bg-(--pg-text-muted)/50',
            ].join(' ')}
          />
          {avatar ? (
            <span aria-hidden="true" className="shrink-0">
              {avatar}
            </span>
          ) : null}
          <FullName
            name={name}
            className="font-sans text-sm sm:text-base font-semibold text-(--pg-text)"
          />
          {isSelf ? (
            <span className="shrink-0 text-[11px] font-medium text-(--pg-primary-text)">(you)</span>
          ) : null}
        </div>

        {isDealer ? (
          <span
            role="img"
            aria-label="Dealer"
            title="Dealer"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-(--pg-surface-3) font-sans text-xs font-bold text-(--pg-text)"
          >
            D
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span
          aria-label={cardLabel}
          className="inline-flex items-center gap-1 text-xs font-semibold text-(--pg-text-muted) tabular-nums"
        >
          <CardsStackIcon size={13} className="text-(--pg-text-muted)" />
          <span>{cardCount}</span>
        </span>

        <div className="flex flex-wrap items-center gap-1">
          {isBot ? <Badge variant="primary">Bot</Badge> : null}
          {score !== undefined ? (
            <span className="text-xs font-semibold text-(--pg-text-muted) tabular-nums">
              {score} pts
            </span>
          ) : null}
          {knockedOut ? <Badge variant="danger">KO</Badge> : null}
          {rank !== undefined ? (
            <Badge
              variant={rank === 1 ? 'accent' : 'success'}
              aria-label={`Finished ${formatOrdinalRank(rank)}`}
            >
              {formatOrdinalRank(rank)}
            </Badge>
          ) : null}
          {passed ? <Badge variant="default">Passed</Badge> : null}
          {isActiveTurn ? <Badge variant="accent">Turn</Badge> : null}
        </div>
      </div>
    </div>
  );
}

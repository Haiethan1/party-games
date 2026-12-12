import type { HTMLAttributes } from 'react';
import { Badge } from '../Badge.js';
import { CardsStackIcon } from '../icons.js';

export interface SeatProps extends HTMLAttributes<HTMLDivElement> {
  name: string;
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
        'flex min-w-0 flex-col rounded-[16px] border transition-all duration-150',
        compact ? 'gap-1.5 px-2.5 py-2 sm:px-3.5 sm:py-2.5' : 'gap-2 px-3.5 py-2.5',
        isActiveTurn
          ? 'border-[#ffcf4a] bg-gradient-to-b from-[#2a2f52] to-[#1f2440] shadow-[0_0_0_2px_rgba(255,207,74,0.22),0_12px_26px_rgba(7,9,18,0.5)]'
          : isSelf
            ? 'border-[#7c5cff]/55 bg-[#222742]'
            : 'border-white/12 bg-[#1b1f33]',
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
              connected ? 'bg-[#35c48b] shadow-[0_0_8px_rgba(53,196,139,0.75)]' : 'bg-[#9aa3c7]/50',
            ].join(' ')}
          />
          <span className="truncate font-display text-sm sm:text-base font-semibold text-[#eef0ff]">
            {name}
          </span>
          {isSelf ? (
            <span className="shrink-0 text-[11px] font-medium text-[#c5b8ff]">(you)</span>
          ) : null}
        </div>

        {isDealer ? (
          <span
            role="img"
            aria-label="Dealer"
            title="Dealer"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#ffcf4a]/70 bg-[#ffcf4a] font-display text-xs font-bold text-[#12141f] shadow-sm"
          >
            D
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span
          aria-label={cardLabel}
          className="inline-flex items-center gap-1 rounded-full bg-[#12141f]/80 px-2 py-0.5 text-xs font-semibold text-[#eef0ff] tabular-nums"
        >
          <CardsStackIcon size={13} className="text-[#c5b8ff]" />
          <span>{cardCount}</span>
        </span>

        <div className="flex flex-wrap items-center gap-1">
          {isBot ? <Badge variant="primary">Bot</Badge> : null}
          {score !== undefined ? (
            <span className="text-xs font-semibold text-[#9aa3c7] tabular-nums">{score} pts</span>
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

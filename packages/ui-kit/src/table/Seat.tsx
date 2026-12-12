import type { HTMLAttributes } from 'react';
import { Badge } from '../Badge.js';
import { CardsStackIcon } from '../icons.js';

export interface SeatProps extends HTMLAttributes<HTMLDivElement> {
  name: string;
  cardCount: number;
  isActiveTurn?: boolean;
  isDealer?: boolean;
  isSelf?: boolean;
  connected?: boolean;
  passed?: boolean;
  score?: number;
}

/** Table seat card showing player name, connection status, card count, active turn highlight, and dealer chip. */
export function Seat({
  name,
  cardCount,
  isActiveTurn = false,
  isDealer = false,
  isSelf = false,
  connected = true,
  passed = false,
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
        'flex flex-col gap-2 rounded-[16px] border px-3.5 py-2.5 transition-all duration-150',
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
        <div className="flex items-center gap-2 min-w-0">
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

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          aria-label={cardLabel}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#12141f]/80 px-2.5 py-0.5 text-xs font-semibold text-[#eef0ff] tabular-nums"
        >
          <CardsStackIcon size={14} className="text-[#c5b8ff]" />
          <span>{cardCount}</span>
        </span>

        <div className="flex items-center gap-1.5">
          {score !== undefined ? (
            <span className="text-xs font-semibold text-[#9aa3c7] tabular-nums">{score} pts</span>
          ) : null}
          {passed ? <Badge variant="default">Passed</Badge> : null}
          {isActiveTurn ? <Badge variant="accent">Turn</Badge> : null}
        </div>
      </div>
    </div>
  );
}

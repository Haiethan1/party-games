import type { HTMLAttributes } from 'react';
import { PoolTokensIcon } from '../icons.js';

export interface PoolProps extends HTMLAttributes<HTMLDivElement> {
  /** Integer points currently in the shared table pool. */
  points: number;
  label?: string;
  unitLabel?: string;
}

/** Shared round points pool display (points have no cash value; never renders currency symbols). */
export function Pool({ points, label = 'Pool', unitLabel, className = '', ...props }: PoolProps) {
  const safePoints = Math.trunc(points);
  const unit = unitLabel ?? (Math.abs(safePoints) === 1 ? 'pt' : 'pts');

  return (
    <div
      role="status"
      aria-label={`${label}: ${safePoints} ${unit}`}
      data-testid="pool-display"
      className={[
        'inline-flex items-center gap-3 rounded-[16px] border border-[#ffcf4a]/35',
        'bg-gradient-to-b from-[#262b49] to-[#1b1f33] px-4 py-2.5',
        'shadow-[0_8px_22px_rgba(7,9,18,0.45)]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#ffcf4a]/15 text-[#ffcf4a]"
      >
        <PoolTokensIcon size={20} />
      </span>

      <div className="flex flex-col leading-tight">
        <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9aa3c7]">
          {label}
        </span>
        <span className="font-display text-xl font-bold text-[#ffcf4a] tabular-nums">
          {safePoints}{' '}
          <span className="text-xs font-semibold uppercase tracking-wide text-[#ffcf4a]/80">
            {unit}
          </span>
        </span>
      </div>
    </div>
  );
}

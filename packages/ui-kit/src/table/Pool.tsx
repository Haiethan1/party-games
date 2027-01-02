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
        'inline-flex items-center gap-2.5 rounded-[12px] border border-(--pg-border)',
        'bg-(--pg-surface-1) px-3.5 py-2',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center text-(--pg-text-muted)"
      >
        <PoolTokensIcon size={18} />
      </span>

      <div className="flex flex-col leading-tight">
        <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-(--pg-text-muted)">
          {label}
        </span>
        <span className="font-sans text-xl font-bold text-(--pg-text) tabular-nums">
          {safePoints}{' '}
          <span className="text-xs font-semibold uppercase tracking-wide text-(--pg-text-muted)">
            {unit}
          </span>
        </span>
      </div>
    </div>
  );
}

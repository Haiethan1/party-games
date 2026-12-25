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
        'inline-flex items-center gap-3 rounded-[16px] border border-(--pg-accent)/35',
        'bg-gradient-to-b from-(--pg-score-panel) to-(--pg-surface-1) px-4 py-2.5',
        'shadow-(--pg-shadow-score-panel)',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-(--pg-accent)/15 text-(--pg-accent-text)"
      >
        <PoolTokensIcon size={20} />
      </span>

      <div className="flex flex-col leading-tight">
        <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-(--pg-text-muted)">
          {label}
        </span>
        <span className="font-display text-xl font-bold text-(--pg-accent-text) tabular-nums">
          {safePoints}{' '}
          <span className="text-xs font-semibold uppercase tracking-wide text-(--pg-accent-text)/80">
            {unit}
          </span>
        </span>
      </div>
    </div>
  );
}

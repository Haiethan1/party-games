import type { HTMLAttributes, ReactNode } from 'react';
import { Panel } from '../Panel.js';
import { formatPointsDelta } from './logic.js';

export interface ScoreboardEntry {
  id: string;
  name: string;
  avatar?: string | undefined;
  score: number;
  delta?: number;
  isSelf?: boolean;
  connected?: boolean;
  nameOverlay?: ReactNode;
}

export interface ScoreboardProps extends HTMLAttributes<HTMLDivElement> {
  entries: readonly ScoreboardEntry[];
  title?: string;
  sortByScore?: boolean;
}

/** Scoreboard listing players with total points and +/- signed integer deltas. */
export function Scoreboard({
  entries,
  title = 'Scoreboard',
  sortByScore = true,
  className = '',
  ...props
}: ScoreboardProps) {
  const ordered = sortByScore
    ? [...entries].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    : [...entries];

  return (
    <Panel
      data-testid="scoreboard"
      className={['flex flex-col gap-3', className].filter(Boolean).join(' ')}
      {...props}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-(--pg-text)">{title}</h2>
        <span className="text-xs font-medium text-(--pg-text-muted)">Points</span>
      </div>

      <ol className="flex flex-col divide-y divide-(--pg-border)">
        {ordered.map((entry, index) => {
          const intScore = Math.trunc(entry.score);
          const hasDelta = entry.delta !== undefined;
          const intDelta = entry.delta !== undefined ? Math.trunc(entry.delta) : 0;
          const deltaText = entry.delta !== undefined ? formatPointsDelta(entry.delta) : '';
          const deltaClass =
            intDelta > 0
              ? 'bg-(--pg-success-soft) text-(--pg-success-text)'
              : intDelta < 0
                ? 'bg-(--pg-danger-soft) text-(--pg-danger-text)'
                : 'text-(--pg-text-muted)';

          return (
            <li
              key={entry.id}
              className={[
                'flex items-center justify-between gap-3 px-2 py-2.5',
                entry.isSelf ? 'bg-(--pg-primary-soft) -mx-2 px-4 rounded-[8px]' : '',
                entry.connected === false ? 'opacity-65' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={[
                    'flex h-6 w-6 shrink-0 items-center justify-center font-sans text-xs font-semibold tabular-nums',
                    index === 0 ? 'text-(--pg-text)' : 'text-(--pg-text-muted)',
                  ].join(' ')}
                >
                  #{index + 1}
                </span>
                <span className="relative min-w-0">
                  {entry.nameOverlay}
                  <span className="flex min-w-0 items-center gap-1">
                    {entry.avatar ? (
                      <span aria-hidden="true" className="shrink-0">
                        {entry.avatar}
                      </span>
                    ) : null}
                    <span className="min-w-0 font-medium text-sm sm:text-base text-(--pg-text) [overflow-wrap:anywhere]">
                      {entry.name}
                    </span>
                  </span>
                </span>
                {entry.isSelf ? (
                  <span className="shrink-0 text-[11px] font-medium text-(--pg-primary-text)">
                    (you)
                  </span>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {hasDelta ? (
                  <span
                    className={[
                      'inline-flex min-w-[36px] items-center justify-center rounded-[6px] px-1.5 py-0.5',
                      'font-sans text-xs font-semibold tabular-nums',
                      deltaClass,
                    ].join(' ')}
                  >
                    {deltaText}
                  </span>
                ) : null}
                <span className="min-w-[44px] text-right font-sans text-base font-bold text-(--pg-text) tabular-nums">
                  {intScore}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

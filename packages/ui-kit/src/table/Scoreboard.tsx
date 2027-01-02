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
  /** Optional header and screen-reader label for each entry's delta value. */
  deltaLabel?: string;
  /** Optional header and screen-reader label for each entry's total score. Defaults to "Points". */
  scoreLabel?: string;
}

/** Scoreboard listing players with total points and +/- signed integer deltas. */
export function Scoreboard({
  entries,
  title = 'Scoreboard',
  sortByScore = true,
  deltaLabel,
  scoreLabel,
  className = '',
  ...props
}: ScoreboardProps) {
  const ordered = sortByScore
    ? [...entries].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    : [...entries];
  const hasColumnLabels = deltaLabel !== undefined || scoreLabel !== undefined;

  return (
    <Panel
      data-testid="scoreboard"
      className={['flex flex-col gap-3', className].filter(Boolean).join(' ')}
      {...props}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-(--pg-text)">{title}</h2>
        {hasColumnLabels ? (
          <div className="flex shrink-0 items-center gap-2 pr-[13px] text-right text-xs font-medium text-(--pg-text-muted) max-[389px]:hidden">
            {deltaLabel ? <span className="min-w-[60px] text-center">{deltaLabel}</span> : null}
            <span className="min-w-[64px]">{scoreLabel ?? 'Points'}</span>
          </div>
        ) : (
          <span className="text-xs font-medium text-(--pg-text-muted)">Points</span>
        )}
      </div>

      <ol className="flex flex-col gap-2">
        {ordered.map((entry, index) => {
          const intScore = Math.trunc(entry.score);
          const hasDelta = entry.delta !== undefined;
          const intDelta = entry.delta !== undefined ? Math.trunc(entry.delta) : 0;
          const deltaText = entry.delta !== undefined ? formatPointsDelta(entry.delta) : '';
          const deltaClass =
            intDelta > 0
              ? 'bg-(--pg-success)/18 text-(--pg-success-text-bright) border-(--pg-success)/35'
              : intDelta < 0
                ? 'bg-(--pg-danger)/18 text-(--pg-danger-text) border-(--pg-danger)/35'
                : 'bg-(--pg-overlay)/8 text-(--pg-text-muted) border-(--pg-overlay)/12';

          return (
            <li
              key={entry.id}
              className={[
                'flex items-center justify-between gap-3 rounded-[14px] border px-3 py-2.5',
                hasColumnLabels
                  ? 'max-[389px]:flex-col max-[389px]:items-stretch max-[389px]:gap-2'
                  : '',
                entry.isSelf
                  ? 'border-(--pg-primary)/55 bg-(--pg-score-panel)/90'
                  : 'border-(--pg-overlay)/10 bg-(--pg-inset)/80',
                entry.connected === false ? 'opacity-65' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={[
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold',
                    index === 0
                      ? 'bg-(--pg-accent) text-(--pg-on-accent)'
                      : 'bg-(--pg-surface-2) text-(--pg-text)',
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

              <div
                className={[
                  'flex shrink-0 items-center gap-2',
                  hasColumnLabels ? 'max-[389px]:justify-end max-[389px]:gap-4' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {hasDelta ? (
                  hasColumnLabels && deltaLabel ? (
                    <span className="contents max-[389px]:flex max-[389px]:flex-col max-[389px]:items-center max-[389px]:gap-0.5">
                      <span
                        aria-hidden="true"
                        className="hidden max-[389px]:inline text-[11px] font-medium leading-tight text-(--pg-text-muted)"
                      >
                        {deltaLabel}
                      </span>
                      <span
                        className={[
                          'inline-flex items-center justify-center rounded-full border px-2 py-0.5',
                          'min-w-[60px]',
                          'font-display text-xs font-semibold tabular-nums',
                          deltaClass,
                        ].join(' ')}
                      >
                        <span className="sr-only">{deltaLabel}: </span>
                        {deltaText}
                      </span>
                    </span>
                  ) : (
                    <span
                      className={[
                        'inline-flex items-center justify-center rounded-full border px-2 py-0.5',
                        hasColumnLabels && deltaLabel ? 'min-w-[60px]' : 'min-w-[38px]',
                        'font-display text-xs font-semibold tabular-nums',
                        deltaClass,
                      ].join(' ')}
                    >
                      {deltaLabel ? <span className="sr-only">{deltaLabel}: </span> : null}
                      {deltaText}
                    </span>
                  )
                ) : hasColumnLabels && deltaLabel ? (
                  <span className="min-w-[60px]" aria-hidden="true" />
                ) : null}
                {hasColumnLabels ? (
                  <span className="contents max-[389px]:flex max-[389px]:flex-col max-[389px]:items-center max-[389px]:gap-0.5">
                    <span
                      aria-hidden="true"
                      className="hidden max-[389px]:inline text-[11px] font-medium leading-tight text-(--pg-text-muted)"
                    >
                      {scoreLabel ?? 'Points'}
                    </span>
                    <span className="min-w-[64px] text-right max-[389px]:text-center font-display text-base font-bold text-(--pg-accent-text) tabular-nums">
                      {scoreLabel ? <span className="sr-only">{scoreLabel}: </span> : null}
                      {intScore}
                    </span>
                  </span>
                ) : (
                  <span className="min-w-[44px] text-right font-display text-base font-bold text-(--pg-accent-text) tabular-nums">
                    {intScore}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

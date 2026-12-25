import type { HTMLAttributes, ReactNode } from 'react';
import { Panel } from '../Panel.js';
import { formatPointsDelta } from './logic.js';

export interface ScoreboardEntry {
  id: string;
  name: string;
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
        <h2 className="font-display text-lg font-semibold text-[#eef0ff]">{title}</h2>
        <span className="text-xs font-medium text-[#9aa3c7]">Points</span>
      </div>

      <ol className="flex flex-col gap-2">
        {ordered.map((entry, index) => {
          const intScore = Math.trunc(entry.score);
          const hasDelta = entry.delta !== undefined;
          const intDelta = entry.delta !== undefined ? Math.trunc(entry.delta) : 0;
          const deltaText = entry.delta !== undefined ? formatPointsDelta(entry.delta) : '';
          const deltaClass =
            intDelta > 0
              ? 'bg-[#35c48b]/18 text-[#5de6af] border-[#35c48b]/35'
              : intDelta < 0
                ? 'bg-[#ff6b81]/18 text-[#ff9ead] border-[#ff6b81]/35'
                : 'bg-white/8 text-[#9aa3c7] border-white/12';

          return (
            <li
              key={entry.id}
              className={[
                'flex items-center justify-between gap-3 rounded-[14px] border px-3 py-2.5',
                entry.isSelf
                  ? 'border-[#7c5cff]/55 bg-[#262b49]/90'
                  : 'border-white/10 bg-[#141726]/80',
                entry.connected === false ? 'opacity-65' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={[
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold',
                    index === 0 ? 'bg-[#ffcf4a] text-[#12141f]' : 'bg-[#242a45] text-[#eef0ff]',
                  ].join(' ')}
                >
                  #{index + 1}
                </span>
                <span className="relative min-w-0">
                  {entry.nameOverlay}
                  <span className="block truncate font-medium text-sm sm:text-base text-[#eef0ff]">
                    {entry.name}
                  </span>
                </span>
                {entry.isSelf ? (
                  <span className="shrink-0 text-[11px] font-medium text-[#c5b8ff]">(you)</span>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {hasDelta ? (
                  <span
                    className={[
                      'inline-flex min-w-[38px] items-center justify-center rounded-full border px-2 py-0.5',
                      'font-display text-xs font-semibold tabular-nums',
                      deltaClass,
                    ].join(' ')}
                  >
                    {deltaText}
                  </span>
                ) : null}
                <span className="min-w-[44px] text-right font-display text-base font-bold text-[#ffcf4a] tabular-nums">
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

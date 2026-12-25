import type { HTMLAttributes } from 'react';
import { Badge } from './Badge.js';
import { CrownIcon } from './icons.js';

export interface PlayerChipProps extends HTMLAttributes<HTMLDivElement> {
  name: string;
  isHost?: boolean;
  isBot?: boolean;
  connected?: boolean;
  score?: number;
  isSelf?: boolean;
  scoreBump?: boolean;
}

/** Compact player badge showing connection state, host crown, name, and optional score. */
export function PlayerChip({
  name,
  isHost = false,
  isBot = false,
  connected = true,
  score,
  isSelf = false,
  scoreBump = false,
  className = '',
  ...props
}: PlayerChipProps) {
  return (
    <div
      className={[
        'inline-flex items-center gap-2 rounded-[14px] border px-3 py-2 text-sm',
        'transition-colors duration-150',
        isSelf
          ? 'bg-[#2a2f4d] border-[#7c5cff]/55 text-[#eef0ff]'
          : 'bg-[#1b1f33] border-white/12 text-[#eef0ff]',
        !connected ? 'opacity-70' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      <span
        role="img"
        aria-label={connected ? 'Connected' : 'Disconnected'}
        title={connected ? 'Connected' : 'Disconnected'}
        className={[
          'h-2.5 w-2.5 shrink-0 rounded-full',
          connected ? 'bg-[#35c48b] shadow-[0_0_8px_rgba(53,196,139,0.75)]' : 'bg-[#9aa3c7]/50',
        ].join(' ')}
      />

      {isHost ? (
        <span
          className="inline-flex shrink-0 items-center text-[#ffcf4a]"
          role="img"
          title="Host"
          aria-label="Host"
        >
          <CrownIcon size={15} />
        </span>
      ) : null}

      <span className="truncate font-medium max-w-[120px] sm:max-w-[160px]">{name}</span>

      {isBot ? <Badge variant="primary">Bot</Badge> : null}

      {isSelf ? <span className="text-[11px] font-medium text-[#c5b8ff]">(you)</span> : null}

      {score !== undefined ? (
        <span
          className={[
            'ml-auto inline-flex min-w-[26px] items-center justify-center rounded-full px-2 py-0.5',
            'bg-[#12141f] font-display text-sm font-semibold text-[#ffcf4a] tabular-nums',
            scoreBump ? 'pg-animate-score-bump' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {score}
        </span>
      ) : null}
    </div>
  );
}

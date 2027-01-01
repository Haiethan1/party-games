import type { HTMLAttributes } from 'react';
import { Badge } from './Badge.js';
import { FullName } from './FullName.js';
import { CrownIcon } from './icons.js';

export interface PlayerChipProps extends HTMLAttributes<HTMLDivElement> {
  name: string;
  avatar?: string | undefined;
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
  avatar,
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
          ? 'bg-(--pg-chip-selected) border-(--pg-primary)/55 text-(--pg-text)'
          : 'bg-(--pg-surface-1) border-(--pg-overlay)/12 text-(--pg-text)',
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
          connected
            ? 'bg-(--pg-success) shadow-(--pg-shadow-success-glow)'
            : 'bg-(--pg-text-muted)/50',
        ].join(' ')}
      />

      {isHost ? (
        <span
          className="inline-flex shrink-0 items-center text-(--pg-accent-text)"
          role="img"
          title="Host"
          aria-label="Host"
        >
          <CrownIcon size={15} />
        </span>
      ) : null}

      {avatar ? (
        <span aria-hidden="true" className="shrink-0">
          {avatar}
        </span>
      ) : null}
      <FullName name={name} className="font-medium max-w-[120px] sm:max-w-[160px]" />

      {isBot ? <Badge variant="primary">Bot</Badge> : null}

      {isSelf ? (
        <span className="text-[11px] font-medium text-(--pg-primary-text)">(you)</span>
      ) : null}

      {score !== undefined ? (
        <span
          className={[
            'ml-auto inline-flex min-w-[26px] items-center justify-center rounded-full px-2 py-0.5',
            'bg-(--pg-bg) font-display text-sm font-semibold text-(--pg-accent-text) tabular-nums',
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

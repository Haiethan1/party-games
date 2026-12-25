import type { HTMLAttributes } from 'react';
import { Badge } from '../Badge.js';
import { Button } from '../Button.js';
import { CheckIcon, CloseIcon, RefreshIcon } from '../icons.js';
import { Card } from './Card.js';
import { isStagingStale, type PlayingCard } from './model.js';

export interface StagingTrayProps extends HTMLAttributes<HTMLDivElement> {
  cards: readonly PlayingCard[];
  stateVersion: number;
  stagedAtVersion: number | null | undefined;
  onSubmit?: () => void;
  onClear?: () => void;
  onRecheck?: () => void;
  submitLabel?: string;
  clearLabel?: string;
  recheckLabel?: string;
  disabled?: boolean;
  submitDisabled?: boolean | undefined;
  statusMessage?: string | undefined;
  emptyMessage?: string;
}

/** Pre-move staging tray that marks queued cards stale when board stateVersion advances and blocks stale submit. */
export function StagingTray({
  cards,
  stateVersion,
  stagedAtVersion,
  onSubmit,
  onClear,
  onRecheck,
  submitLabel = 'Submit pre-move',
  clearLabel = 'Clear',
  recheckLabel = 'Re-check',
  disabled = false,
  submitDisabled = false,
  statusMessage,
  emptyMessage = 'Tap cards in your hand to stage a pre-move',
  className = '',
  ...props
}: StagingTrayProps) {
  const hasCards = cards.length > 0;
  const stale = isStagingStale(stateVersion, stagedAtVersion, cards.length);
  const canSubmit = hasCards && !stale && !disabled && !submitDisabled;

  const handleSubmit = () => {
    if (!canSubmit) {
      return;
    }
    onSubmit?.();
  };

  return (
    <section
      aria-label="Staging tray"
      data-testid="staging-tray"
      data-stale={stale ? 'true' : 'false'}
      className={[
        'flex flex-col justify-between gap-2 rounded-[16px] border p-3 transition-colors duration-150',
        stale
          ? 'border-[#ff6b81]/60 bg-[#ff6b81]/10'
          : hasCards
            ? 'border-[#7c5cff]/55 bg-[#1e233b]'
            : 'border-white/12 bg-[#141726]/80',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      <div className="flex h-[28px] flex-nowrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate whitespace-nowrap font-display text-base font-semibold text-[#eef0ff]">
            Staging tray
          </h3>
          <span className="shrink-0 whitespace-nowrap text-xs font-medium text-[#9aa3c7] tabular-nums">
            Board v{stateVersion}
          </span>
        </div>

        <div className="shrink-0">
          {!hasCards ? (
            <Badge variant="default">Empty</Badge>
          ) : stale ? (
            <Badge variant="danger">Re-check</Badge>
          ) : (
            <Badge variant="success">Staged v{stagedAtVersion ?? stateVersion}</Badge>
          )}
        </div>
      </div>

      {!hasCards ? (
        <div className="flex h-[90px] items-center justify-center rounded-[12px] border border-dashed border-white/15 px-3 text-center text-xs sm:text-sm text-[#9aa3c7]">
          {emptyMessage}
        </div>
      ) : (
        <div
          className={[
            'flex h-[90px] flex-nowrap items-center gap-2 overflow-x-auto overflow-y-hidden rounded-[12px] border p-2',
            stale
              ? 'border-dashed border-[#ff6b81]/50 bg-[#141726]/70 opacity-75'
              : 'border-transparent',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {cards.map((card) => (
            <Card key={card.id} card={card} size="sm" interactive={false} />
          ))}
        </div>
      )}

      <div className="flex h-[52px] items-center overflow-hidden">
        {stale ? (
          <p role="status" className="line-clamp-3 text-xs font-medium leading-snug text-[#ff9ead]">
            Table updated from v{stagedAtVersion} to v{stateVersion}. Re-check your staged cards
            before submitting.
          </p>
        ) : statusMessage ? (
          <p role="status" className="line-clamp-3 text-xs leading-snug text-[#9aa3c7]">
            {statusMessage}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {stale ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={disabled || !onRecheck}
            onClick={onRecheck}
            className="w-full"
          >
            <RefreshIcon size={16} />
            <span>{recheckLabel}</span>
          </Button>
        ) : onSubmit ? (
          <div aria-hidden="true" className="min-h-[44px]" />
        ) : null}

        <Button
          size="sm"
          variant="ghost"
          disabled={disabled || !hasCards}
          onClick={onClear}
          className={!onSubmit && !stale ? 'col-span-2 w-full' : 'w-full'}
        >
          <CloseIcon size={16} />
          <span>{clearLabel}</span>
        </Button>

        {onSubmit ? (
          <Button
            size="sm"
            variant="primary"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className="col-span-2 w-full"
          >
            <CheckIcon size={16} />
            <span>{submitLabel}</span>
          </Button>
        ) : null}
      </div>
    </section>
  );
}

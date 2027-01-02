import type { HTMLAttributes } from 'react';
import { Badge } from '../Badge.js';
import { Button } from '../Button.js';
import { CheckIcon, CloseIcon, RefreshIcon } from '../icons.js';
import { Card } from './Card.js';
import { isStagingStale, type PlayingCard } from './model.js';

export interface StagingTrayProps extends HTMLAttributes<HTMLDivElement> {
  compactEmpty?: boolean;
  cards: readonly PlayingCard[];
  stages?: readonly { cards: readonly PlayingCard[]; when: 'follow' | 'lead' | 'pass' }[];
  onRemoveStage?: (index: number) => void;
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
  compactEmpty = false,
  cards,
  stages,
  onRemoveStage,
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
  const hasCards = cards.length > 0 || (stages !== undefined && stages.length > 0);
  const stale = isStagingStale(stateVersion, stagedAtVersion, hasCards ? 1 : 0);
  const canSubmit = hasCards && !stale && !disabled && !submitDisabled;

  const handleSubmit = () => {
    if (!canSubmit) {
      return;
    }
    onSubmit?.();
  };

  if (compactEmpty && !hasCards) {
    return (
      <section
        aria-label="Staging tray"
        data-testid="staging-tray"
        data-stale="false"
        className={`flex h-14 items-center gap-2 overflow-hidden rounded-[16px] bg-(--pg-inset)/65 px-3 ${className}`}
        {...props}
      >
        {!statusMessage ? (
          <h3 className="shrink-0 text-sm font-semibold text-(--pg-text)">Staging tray</h3>
        ) : null}
        <Badge variant="default">Empty</Badge>
        <p
          role={statusMessage ? 'status' : undefined}
          className="line-clamp-3 min-w-0 text-xs leading-tight text-(--pg-text-muted)"
        >
          {statusMessage ?? 'Stage a pre-move from your hand'}
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="Staging tray"
      data-testid="staging-tray"
      data-stale={stale ? 'true' : 'false'}
      className={[
        'flex flex-col justify-between gap-2 rounded-[16px] p-3 transition-colors duration-150',
        stale
          ? 'border border-(--pg-danger)/60 bg-(--pg-danger)/10'
          : hasCards
            ? 'border border-(--pg-border-strong) bg-(--pg-surface-1)'
            : 'border border-transparent bg-(--pg-inset)/65',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      <div className="flex h-[28px] flex-nowrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate whitespace-nowrap font-sans text-sm font-semibold text-(--pg-text)">
            Staging tray
          </h3>
        </div>

        <div className="shrink-0">
          {!hasCards ? (
            <Badge variant="default">Empty</Badge>
          ) : stale ? (
            <Badge variant="danger">Re-check</Badge>
          ) : (
            <Badge variant="success">Staged</Badge>
          )}
        </div>
      </div>

      {!hasCards ? (
        <div className="flex h-[90px] items-center justify-center rounded-[12px] border border-dashed border-(--pg-border) px-3 text-center text-xs sm:text-sm text-(--pg-text-muted)">
          {emptyMessage}
        </div>
      ) : (
        <div
          className={[
            'flex h-[90px] flex-nowrap items-center gap-2 overflow-x-auto overflow-y-hidden rounded-[12px] border p-2',
            stale
              ? 'border-dashed border-(--pg-danger)/50 bg-(--pg-inset)/70 opacity-75'
              : 'border-transparent',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {stages
            ? stages.map((stage, index) => (
                <div
                  key={
                    stage.when === 'pass' ? 'pass' : stage.cards.map((card) => card.id).join(',')
                  }
                  className="flex shrink-0 items-center gap-1"
                >
                  <span className="text-xs text-(--pg-text)">
                    {index + 1}. {stage.when}
                  </span>
                  {stage.cards.map((card) => (
                    <Card key={card.id} card={card} size="sm" interactive={false} />
                  ))}
                  <button
                    type="button"
                    aria-label={`Remove stage ${index + 1}`}
                    disabled={disabled}
                    onClick={() => onRemoveStage?.(index)}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-(--pg-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)"
                  >
                    <CloseIcon size={16} />
                  </button>
                </div>
              ))
            : cards.map((card) => <Card key={card.id} card={card} size="sm" interactive={false} />)}
        </div>
      )}

      <div className="flex h-[52px] items-center overflow-hidden">
        {stale ? (
          <p
            role="status"
            className="line-clamp-3 text-xs font-medium leading-snug text-(--pg-danger-text)"
          >
            Table changed. Re-check your staged cards before submitting.
          </p>
        ) : statusMessage ? (
          <p role="status" className="line-clamp-3 text-xs leading-snug text-(--pg-text-muted)">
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

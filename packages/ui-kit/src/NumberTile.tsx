import { forwardRef, type ButtonHTMLAttributes } from 'react';

export type NumberTileState = 'idle' | 'used' | 'pressed';

export interface NumberTileProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  value: number | string;
  tileState?: NumberTileState;
}

const TILE_STATE_CLASSES: Record<NumberTileState, string> = {
  idle: [
    'bg-gradient-to-b from-(--pg-tile-top) to-(--pg-tile-bottom) text-(--pg-text)',
    'border-(--pg-overlay)/20 shadow-(--pg-shadow-number-tile)',
    'hover:from-(--pg-tile-hover-top) hover:to-(--pg-tile-hover-bottom) hover:border-(--pg-primary)/65',
    'active:translate-y-[3px] active:shadow-(--pg-shadow-tile-pressed)',
  ].join(' '),
  pressed: [
    'bg-gradient-to-b from-(--pg-primary) to-(--pg-primary-gradient-bottom) text-(--pg-on-primary)',
    'border-(--pg-accent)/70 translate-y-[3px]',
    'shadow-(--pg-shadow-tile-selected)',
  ].join(' '),
  used: [
    'bg-(--pg-tile-disabled) text-(--pg-text-muted)/45 border-(--pg-overlay)/8',
    'translate-y-[3px] shadow-none cursor-not-allowed',
  ].join(' '),
};

/** Large tactile number tile button for Challenge 24 hands. */
export const NumberTile = forwardRef<HTMLButtonElement, NumberTileProps>(function NumberTile(
  { value, tileState = 'idle', disabled = false, className = '', ...props },
  ref,
) {
  const isUsed = tileState === 'used';
  const isDisabled = disabled || isUsed;

  return (
    <button
      ref={ref}
      type="button"
      disabled={isDisabled}
      aria-pressed={tileState === 'pressed' ? true : isUsed ? true : false}
      data-tile-state={tileState}
      className={[
        'relative flex min-h-[68px] min-w-[64px] w-full aspect-square items-center justify-center',
        'rounded-[16px] border-2 font-display text-3xl sm:text-4xl font-bold tabular-nums select-none',
        'transition-all duration-150 ease-out cursor-pointer',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)',
        TILE_STATE_CLASSES[tileState],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      <span>{value}</span>
      {isUsed ? (
        <span
          aria-hidden="true"
          className="absolute top-1.5 right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-(--pg-success)/20 text-(--pg-success-icon)"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m5 12 4.5 4.5L19 7" />
          </svg>
        </span>
      ) : null}
    </button>
  );
});

import { forwardRef, type ButtonHTMLAttributes } from 'react';

export type NumberTileState = 'idle' | 'used' | 'pressed';

export interface NumberTileProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  value: number | string;
  tileState?: NumberTileState;
}

const TILE_STATE_CLASSES: Record<NumberTileState, string> = {
  idle: [
    'bg-gradient-to-b from-[#2a3152] to-[#1f2540] text-[#eef0ff]',
    'border-white/20 shadow-[0_6px_0_rgba(10,12,24,0.7),0_12px_22px_rgba(7,9,18,0.45)]',
    'hover:from-[#323a61] hover:to-[#242b4a] hover:border-[#7c5cff]/65',
    'active:translate-y-[3px] active:shadow-[0_3px_0_rgba(10,12,24,0.7)]',
  ].join(' '),
  pressed: [
    'bg-gradient-to-b from-[#7c5cff] to-[#623ee8] text-white',
    'border-[#ffcf4a]/70 translate-y-[3px]',
    'shadow-[0_3px_0_rgba(10,12,24,0.7),0_0_20px_rgba(124,92,255,0.45)]',
  ].join(' '),
  used: [
    'bg-[#161928] text-[#9aa3c7]/45 border-white/8',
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
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a]',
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
          className="absolute top-1.5 right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#35c48b]/20 text-[#35c48b]"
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

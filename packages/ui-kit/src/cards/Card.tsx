import { CheckIcon } from '../icons.js';
import { forwardRef, useId, type ButtonHTMLAttributes } from 'react';
import { formatCardLabel, isRedSuit, type PlayingCard } from './model.js';
import { SuitIcon } from './SuitIcon.js';

export type CardSize = 'sm' | 'md' | 'lg';

export interface CardBaseProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  selected?: boolean;
  disabled?: boolean;
  size?: CardSize;
  /** Explicitly control whether the card renders as an interactive button (defaults to true when onClick is provided). */
  interactive?: boolean;
}

export type CardProps =
  | (CardBaseProps & { faceDown: true; card?: PlayingCard })
  | (CardBaseProps & { faceDown?: boolean; card: PlayingCard });

const SIZE_CLASSES: Record<
  CardSize,
  { box: string; rank: string; pipCorner: number; pipCenter: number }
> = {
  sm: {
    box: 'w-[50px] h-[72px] rounded-[10px] p-1',
    rank: 'text-xs',
    pipCorner: 11,
    pipCenter: 18,
  },
  md: {
    box: 'w-[54px] h-[78px] sm:w-[64px] sm:h-[92px] rounded-[12px] p-1.5',
    rank: 'text-sm sm:text-base',
    pipCorner: 12,
    pipCenter: 21,
  },
  lg: {
    box: 'w-[74px] h-[106px] rounded-[14px] p-2',
    rank: 'text-lg',
    pipCorner: 14,
    pipCenter: 28,
  },
};

function CardFace({ card, size }: { card: PlayingCard; size: CardSize }) {
  const red = isRedSuit(card.suit);
  const spec = SIZE_CLASSES[size];
  const colorClass = red ? 'text-[#c91f3b]' : 'text-[#161a2e]';

  return (
    <span className={`relative flex h-full w-full flex-col justify-between ${colorClass}`}>
      {/* Top-left corner index identifies each card in the hand's rows. */}
      <span
        data-size={size}
        className="pg-card-corner flex w-[18px] flex-col items-center leading-none"
      >
        <span
          className={`pg-card-rank font-sans font-bold tracking-tight tabular-nums ${spec.rank}`}
        >
          {card.rank}
        </span>
        <SuitIcon suit={card.suit} size={spec.pipCorner} className="pg-card-pip mt-0.5 shrink-0" />
      </span>

      {/* Center suit pip */}
      <span
        aria-hidden="true"
        className="pg-card-center-pip pointer-events-none absolute inset-0 flex items-center justify-center opacity-90"
      >
        <SuitIcon suit={card.suit} size={spec.pipCenter} />
      </span>

      {/* Mirrored bottom-right corner index */}
      {size !== 'sm' ? (
        <span
          aria-hidden="true"
          className="pg-card-mirror-corner ml-auto flex w-[18px] rotate-180 flex-col items-center leading-none"
        >
          <span
            data-mirror-rank={card.rank}
            className={`font-sans font-bold tracking-tight tabular-nums before:content-[attr(data-mirror-rank)] ${spec.rank}`}
          />
          <SuitIcon suit={card.suit} size={spec.pipCorner} className="mt-0.5 shrink-0" />
        </span>
      ) : null}
    </span>
  );
}

function CardBack() {
  const uid = useId();
  const patternId = `pg-card-back-${uid}`;

  return (
    <span
      aria-hidden="true"
      className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[8px] border border-[#ffcf4a]/40 bg-[#231d4f]"
    >
      <svg
        className="h-full w-full text-[#7c5cff]/50"
        viewBox="0 0 60 88"
        preserveAspectRatio="none"
      >
        <defs>
          <pattern id={patternId} width="12" height="12" patternUnits="userSpaceOnUse">
            <path d="M6 0 12 6 6 12 0 6Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
          </pattern>
        </defs>
        <rect width="60" height="88" fill={`url(#${patternId})`} />
        <circle
          cx="30"
          cy="44"
          r="11"
          fill="#1b1640"
          stroke="#ffcf4a"
          strokeOpacity="0.65"
          strokeWidth="1.5"
        />
        <path d="M30 37 35 44 30 51 25 44Z" fill="#ffcf4a" fillOpacity="0.85" />
      </svg>
    </span>
  );
}

/** Tactile playing card supporting face-up/down, selection, disabled state, and accessible suit contrast. */
export const Card = forwardRef<HTMLButtonElement, CardProps>(function Card(
  {
    card,
    faceDown = false,
    selected = false,
    disabled = false,
    size = 'md',
    interactive,
    className = '',
    onClick,
    'aria-label': ariaLabelProp,
    style,
    ...rest
  },
  ref,
) {
  const isInteractive = interactive ?? Boolean(onClick);
  const spec = SIZE_CLASSES[size];
  const isFaceDown = Boolean(faceDown || !card);
  const accessibleLabel =
    ariaLabelProp ?? (isFaceDown || !card ? 'Face-down card' : formatCardLabel(card));

  const sharedClasses = [
    'relative inline-flex shrink-0 select-none text-left transition-all duration-150 ease-out',
    spec.box,
    isFaceDown
      ? 'border border-[#ffcf4a]/35 bg-[#1e1848] bg-gradient-to-br from-[#342a73] to-[#1e1848] shadow-[0_6px_14px_rgba(5,7,15,0.5)]'
      : 'border border-[#d5daeb] bg-[#ffffff] bg-gradient-to-b from-[#ffffff] to-[#eef1f9] shadow-[0_6px_16px_rgba(5,7,15,0.45)]',
    selected
      ? '-translate-y-2.5 ring-2 ring-[#ffcf4a] border-[#ffcf4a] shadow-[0_10px_20px_rgba(5,7,15,0.28)]'
      : '',
    disabled ? 'opacity-45 grayscale-[30%] cursor-not-allowed' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const dataAttrs = {
    'data-card-id': isFaceDown || !card ? undefined : card.id,
    'data-suit': isFaceDown || !card ? undefined : card.suit,
    'data-rank': isFaceDown || !card ? undefined : card.rank,
    'data-face-down': isFaceDown ? 'true' : undefined,
    'data-selected': selected ? 'true' : undefined,
    'data-disabled': disabled ? 'true' : undefined,
  };

  if (!isInteractive) {
    return (
      <div
        role="img"
        aria-label={accessibleLabel}
        aria-disabled={disabled || undefined}
        className={sharedClasses}
        style={style}
        {...dataAttrs}
      >
        {isFaceDown || !card ? <CardBack /> : <CardFace card={card} size={size} />}
      </div>
    );
  }

  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      aria-label={accessibleLabel}
      onClick={onClick}
      style={style}
      className={[
        sharedClasses,
        'cursor-pointer touch-manipulation',
        selected ? '' : 'hover:not-disabled:-translate-y-1',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a]',
      ].join(' ')}
      {...dataAttrs}
      {...rest}
    >
      {isFaceDown || !card ? <CardBack /> : <CardFace card={card} size={size} />}
      {selected ? (
        <span
          aria-hidden="true"
          className="pg-card-check absolute right-1 top-1 rounded-full bg-(--pg-card-ink) text-(--pg-card-face)"
        >
          <CheckIcon size={14} />
        </span>
      ) : null}
    </button>
  );
});

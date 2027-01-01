import { useEffect, useId, useRef, useState, type HTMLAttributes } from 'react';
import type { HandMove } from './Hand.js';

export type OpponentHandOrientation = 'horizontal' | 'vertical';
export type OpponentHandSize = 'xs' | 'sm';

export interface OpponentHandProps extends HTMLAttributes<HTMLDivElement> {
  /** Exact remaining card count to render as face-down card backs (clamped to >= 0 integer). */
  count: number;
  /** Horizontal fan (top seat / compact mobile) or vertical fan (left/right desktop seats). */
  orientation?: OpponentHandOrientation;
  /** Card-back dimensions: 'xs' (compact mobile/tight side) or 'sm' (desktop). */
  size?: OpponentHandSize;
  /** Optional subtle tilt/fan arc; defaults to true when count > 2. */
  fanned?: boolean;
  /** Accessible region label (must not expose card identities or require numeric count). */
  label?: string;
  raised?: readonly number[] | undefined;
  motion?: (HandMove & { seq: number }) | undefined;
}

const PORTRAIT_DIMS: Record<OpponentHandSize, { width: number; height: number; radius: string }> = {
  xs: { width: 30, height: 42, radius: 'rounded-[6px]' },
  sm: { width: 46, height: 64, radius: 'rounded-[8px]' },
};

const LANDSCAPE_DIMS: Record<OpponentHandSize, { width: number; height: number; radius: string }> =
  {
    xs: { width: 42, height: 30, radius: 'rounded-[6px]' },
    sm: { width: 64, height: 46, radius: 'rounded-[8px]' },
  };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeCount(count: number): number {
  if (!Number.isFinite(count)) {
    return 0;
  }
  return Math.max(0, Math.floor(count));
}

function OpponentCardBack({
  orientation,
  radiusClass,
}: {
  orientation: OpponentHandOrientation;
  radiusClass: string;
}) {
  const uid = useId();
  const patternId = `pg-opp-back-${uid}`;
  const isVertical = orientation === 'vertical';

  return (
    <span
      aria-hidden="true"
      className={[
        'relative flex h-full w-full items-center justify-center overflow-hidden border border-[#ffcf4a]/40 bg-[#231d4f]',
        radiusClass,
      ].join(' ')}
    >
      {isVertical ? (
        <svg
          className="h-full w-full text-[#7c5cff]/50"
          viewBox="0 0 88 60"
          preserveAspectRatio="none"
        >
          <defs>
            <pattern id={patternId} width="12" height="12" patternUnits="userSpaceOnUse">
              <path d="M6 0 12 6 6 12 0 6Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
            </pattern>
          </defs>
          <rect width="88" height="60" fill={`url(#${patternId})`} />
          <circle
            cx="44"
            cy="30"
            r="11"
            fill="#1b1640"
            stroke="#ffcf4a"
            strokeOpacity="0.65"
            strokeWidth="1.5"
          />
          <path d="M37 30 44 25 51 30 44 35Z" fill="#ffcf4a" fillOpacity="0.85" />
        </svg>
      ) : (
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
      )}
    </span>
  );
}

/** Face-down fanned opponent card backs without exposing card identities or numeric count text. */
export function OpponentHand({
  count,
  orientation = 'horizontal',
  size = 'sm',
  fanned,
  label = 'Opponent hand',
  raised = [],
  motion,
  className = '',
  ...props
}: OpponentHandProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);

  const normalizedCount = normalizeCount(count);
  const shouldFan = (fanned ?? true) && normalizedCount > 2;
  const [doneSeq, setDoneSeq] = useState<number | undefined>();
  useEffect(() => {
    if (!motion) return;
    const timer = window.setTimeout(() => setDoneSeq(motion.seq), 500);
    return () => window.clearTimeout(timer);
  }, [motion?.seq]);
  const motionFor = (index: number, step: number) => {
    if (!motion || doneSeq === motion.seq) return {};
    if (motion.type === 'sort') return { 'data-motion': 'sort', className: 'pg-opponent-shuffle' };
    const offset = index - motion.to;
    if (offset < 0 || offset >= motion.from.length) return {};
    const delta = (motion.from[offset]! - index) * step;
    return {
      'data-motion': 'move',
      className: 'pg-opponent-move',
      style: {
        '--pg-motion-x': orientation === 'horizontal' ? `${delta}px` : '0px',
        '--pg-motion-y': orientation === 'vertical' ? `${delta}px` : '0px',
      },
    };
  };

  useEffect(() => {
    if (orientation !== 'horizontal') {
      return;
    }
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const initialWidth = Math.max(0, el.clientWidth - 8);
    if (initialWidth > 0) {
      setMeasuredWidth(initialWidth);
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      const contentWidth = entry.contentRect.width;
      if (contentWidth > 0) {
        setMeasuredWidth(contentWidth);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [orientation]);

  if (normalizedCount === 0) {
    const emptyClass =
      orientation === 'vertical'
        ? size === 'sm'
          ? 'w-[72px] min-h-[54px]'
          : 'w-[50px] min-h-[38px]'
        : size === 'sm'
          ? 'w-full min-h-[64px]'
          : 'w-full min-h-[42px]';

    return (
      <div
        ref={containerRef}
        role="region"
        aria-label={label}
        data-testid="opponent-hand"
        data-orientation={orientation}
        data-card-count={0}
        className={[
          'flex items-center justify-center select-none',
          orientation === 'horizontal' ? 'box-border w-full min-w-0 px-1' : '',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        {...props}
      >
        <div
          aria-hidden="true"
          className={[
            'rounded-[8px] border border-dashed border-white/15 bg-black/10',
            emptyClass,
          ].join(' ')}
        />
      </div>
    );
  }

  const mid = (normalizedCount - 1) / 2;

  if (orientation === 'vertical') {
    const dims = LANDSCAPE_DIMS[size];
    const cardW = dims.width;
    const cardH = dims.height;
    const maxHeight = 180;
    const maxStep = size === 'sm' ? 16 : 11;
    const step =
      normalizedCount === 1
        ? cardH
        : Math.min(maxStep, Math.max(1, (maxHeight - cardH) / (normalizedCount - 1)));
    const stackHeight = cardH + (normalizedCount - 1) * step;

    return (
      <div
        ref={containerRef}
        role="region"
        aria-label={label}
        data-testid="opponent-hand"
        data-orientation={orientation}
        data-card-count={normalizedCount}
        className={['inline-flex items-center justify-center select-none', className]
          .filter(Boolean)
          .join(' ')}
        {...props}
      >
        <div
          className="relative"
          style={{
            width: `${cardW + 8}px`,
            height: `${stackHeight + 8}px`,
          }}
        >
          {Array.from({ length: normalizedCount }, (_, index) => {
            const dist = index - mid;
            const angleDeg = shouldFan ? clamp(dist * 0.8, -4, 4) : 0;
            const topPx = 4 + index * step;
            const animation = motionFor(index, step);

            return (
              <div
                key={`${index}-${animation['data-motion'] ? motion?.seq : ''}`}
                role="img"
                aria-label={raised.includes(index) ? 'Face-down card, raised' : 'Face-down card'}
                data-motion={animation['data-motion']}
                data-testid="opponent-card-back"
                data-face-down="true"
                className={[
                  'absolute border border-[#ffcf4a]/35 bg-[#1e1848] bg-gradient-to-br from-[#342a73] to-[#1e1848] p-[2px] shadow-[0_3px_8px_rgba(5,7,15,0.45)]',
                  dims.radius,
                  animation.className,
                ].join(' ')}
                style={{
                  width: `${cardW}px`,
                  height: `${cardH}px`,
                  left: '4px',
                  top: `${topPx}px`,
                  zIndex: index + 1,
                  transform: angleDeg !== 0 ? `rotate(${angleDeg}deg)` : undefined,
                  translate: raised.includes(index) ? '5px 0' : undefined,
                  ...animation.style,
                }}
              >
                <OpponentCardBack orientation="vertical" radiusClass={dims.radius} />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const dims = PORTRAIT_DIMS[size];
  const cardW = dims.width;
  const cardH = dims.height;
  const fallbackWidth = size === 'xs' ? 76 : 280;
  const effectiveWidth = measuredWidth ?? fallbackWidth;
  const usableWidth = Math.max(cardW, effectiveWidth);
  const maxStep = Math.round(cardW * 0.45);
  const step =
    normalizedCount === 1
      ? cardW
      : Math.min(maxStep, Math.max(1, (usableWidth - cardW) / (normalizedCount - 1)));
  const trackWidth = cardW + (normalizedCount - 1) * step;

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={label}
      data-testid="opponent-hand"
      data-orientation={orientation}
      data-card-count={normalizedCount}
      className={[
        'box-border flex w-full min-w-0 items-center justify-center px-1 select-none',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      <div
        className="relative"
        style={{
          width: `${trackWidth}px`,
          height: `${cardH + 8}px`,
        }}
      >
        {Array.from({ length: normalizedCount }, (_, index) => {
          const dist = index - mid;
          const angleDeg = shouldFan ? clamp(dist * 1.1, -6, 6) : 0;
          const arcY = shouldFan ? Math.min(4, dist * dist * 0.14) : 0;
          const leftPx = index * step;
          const animation = motionFor(index, step);

          return (
            <div
              key={`${index}-${animation['data-motion'] ? motion?.seq : ''}`}
              role="img"
              aria-label={raised.includes(index) ? 'Face-down card, raised' : 'Face-down card'}
              data-motion={animation['data-motion']}
              data-testid="opponent-card-back"
              data-face-down="true"
              className={[
                'absolute border border-[#ffcf4a]/35 bg-[#1e1848] bg-gradient-to-br from-[#342a73] to-[#1e1848] p-[2px] shadow-[0_3px_8px_rgba(5,7,15,0.45)]',
                dims.radius,
                animation.className,
              ].join(' ')}
              style={{
                width: `${cardW}px`,
                height: `${cardH}px`,
                left: `${leftPx}px`,
                top: `${arcY}px`,
                zIndex: index + 1,
                transform: angleDeg !== 0 ? `rotate(${angleDeg}deg)` : undefined,
                translate: raised.includes(index) ? '0 -5px' : undefined,
                ...animation.style,
              }}
            >
              <OpponentCardBack orientation="horizontal" radiusClass={dims.radius} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

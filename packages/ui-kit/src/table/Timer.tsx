import { useEffect, useRef, useState, type HTMLAttributes } from 'react';
import { computeTimerProgress } from './logic.js';

export interface TimerProps extends HTMLAttributes<HTMLDivElement> {
  /** Epoch timestamp (ms) when the countdown expires. */
  deadlineMs: number;
  /** Total duration (ms) represented by a full ring. */
  durationMs: number;
  /** Injectable clock function for deterministic testing (defaults to Date.now). */
  now?: () => number;
  /** Diameter of the circular ring in pixels. */
  size?: number;
  label?: string;
  onExpire?: () => void;
  tickIntervalMs?: number;
}

const RING_RADIUS = 26;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** Circular SVG countdown timer driven by a deadline and injectable clock. */
export function Timer({
  deadlineMs,
  durationMs,
  now = () => Date.now(),
  size = 68,
  label = 'Turn timer',
  onExpire,
  tickIntervalMs = 100,
  className = '',
  ...props
}: TimerProps) {
  const nowRef = useRef(now);
  nowRef.current = now;

  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  const [nowMs, setNowMs] = useState<number>(() => nowRef.current());
  const expiredNotifiedForDeadlineRef = useRef<number | null>(null);

  useEffect(() => {
    setNowMs(nowRef.current());
    const id = setInterval(() => {
      setNowMs(nowRef.current());
    }, tickIntervalMs);
    return () => clearInterval(id);
  }, [deadlineMs, durationMs, tickIntervalMs]);

  const { remainingSeconds, progress, isExpired, isUrgent } = computeTimerProgress(
    deadlineMs,
    durationMs,
    nowMs,
  );

  useEffect(() => {
    if (isExpired && expiredNotifiedForDeadlineRef.current !== deadlineMs) {
      expiredNotifiedForDeadlineRef.current = deadlineMs;
      onExpireRef.current?.();
    }
  }, [deadlineMs, isExpired]);

  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progress);
  const strokeColor = isExpired
    ? 'var(--pg-text-muted)'
    : isUrgent
      ? 'var(--pg-danger)'
      : 'var(--pg-primary)';
  const textColor = isExpired
    ? 'text-(--pg-text-muted)'
    : isUrgent
      ? 'text-(--pg-danger-icon)'
      : 'text-(--pg-text)';
  const ariaLabel = isExpired
    ? `${label}: expired`
    : `${label}: ${remainingSeconds} ${remainingSeconds === 1 ? 'second' : 'seconds'} remaining`;

  return (
    <div
      role="timer"
      aria-label={ariaLabel}
      data-testid="countdown-timer"
      data-expired={isExpired ? 'true' : 'false'}
      data-urgent={isUrgent ? 'true' : 'false'}
      className={['relative inline-flex shrink-0 items-center justify-center', className]
        .filter(Boolean)
        .join(' ')}
      style={{ width: `${size}px`, height: `${size}px` }}
      {...props}
    >
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="-rotate-90">
        <circle
          cx="32"
          cy="32"
          r={RING_RADIUS}
          fill="var(--pg-timer-fill)"
          stroke="var(--pg-timer-border)"
          strokeWidth="5"
        />
        <circle
          cx="32"
          cy="32"
          r={RING_RADIUS}
          fill="none"
          stroke={strokeColor}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={strokeDashoffset}
          style={{ transition: 'stroke-dashoffset 100ms linear, stroke 150ms ease' }}
        />
      </svg>

      <span
        className={[
          'absolute font-display text-base font-bold tabular-nums leading-none',
          textColor,
        ].join(' ')}
      >
        {remainingSeconds}s
      </span>
    </div>
  );
}

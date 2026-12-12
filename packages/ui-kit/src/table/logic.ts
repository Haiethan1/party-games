export interface TimerProgress {
  remainingMs: number;
  remainingSeconds: number;
  progress: number;
  isExpired: boolean;
  isUrgent: boolean;
}

/** Computes remaining time and normalized countdown progress [0..1] from a deadline. */
export function computeTimerProgress(
  deadlineMs: number,
  durationMs: number,
  nowMs: number,
): TimerProgress {
  const remainingMs = Math.max(0, deadlineMs - nowMs);
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const progress = durationMs > 0 ? Math.min(1, Math.max(0, remainingMs / durationMs)) : 0;
  const isExpired = remainingMs <= 0;
  const isUrgent = !isExpired && (remainingMs <= 5000 || progress <= 0.2);

  return {
    remainingMs,
    remainingSeconds,
    progress,
    isExpired,
    isUrgent,
  };
}

/** Formats an integer points delta with an explicit +/- sign for non-zero values. */
export function formatPointsDelta(delta: number): string {
  const integer = Math.trunc(delta);
  if (integer > 0) {
    return `+${integer}`;
  }
  return `${integer}`;
}

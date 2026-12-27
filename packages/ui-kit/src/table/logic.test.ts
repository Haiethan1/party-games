import { describe, expect, it } from 'vitest';
import { computeTimerProgress, formatPointsDelta } from './logic.js';

describe('table/logic', () => {
  it('computes timer progress, urgency, and expiration from deadline and clock', () => {
    const duration = 20_000;
    const deadline = 100_000;

    expect(computeTimerProgress(deadline, duration, 80_000)).toEqual({
      remainingMs: 20_000,
      remainingSeconds: 20,
      progress: 1,
      isExpired: false,
      isUrgent: false,
    });

    expect(computeTimerProgress(deadline, duration, 95_500)).toEqual({
      remainingMs: 4500,
      remainingSeconds: 5,
      progress: 0.225,
      isExpired: false,
      isUrgent: true,
    });

    expect(computeTimerProgress(deadline, duration, 102_000)).toEqual({
      remainingMs: 0,
      remainingSeconds: 0,
      progress: 0,
      isExpired: true,
      isUrgent: false,
    });
  });

  it('formats integer points deltas with explicit +/- signs', () => {
    expect(formatPointsDelta(15)).toBe('+15');
    expect(formatPointsDelta(-8)).toBe('-8');
    expect(formatPointsDelta(0)).toBe('0');
    expect(formatPointsDelta(3.9)).toBe('+3');
  });
});

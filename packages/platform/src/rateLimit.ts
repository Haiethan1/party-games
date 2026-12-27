export interface TokenBucketOptions {
  capacity?: number | undefined;
  refillPerSec?: number | undefined;
  now?: (() => number) | undefined;
}

const DEFAULT_CAPACITY = 20;
const DEFAULT_REFILL_PER_SEC = 10;

/** Token bucket rate limiter with injectable clock. */
export class TokenBucket {
  readonly capacity: number;
  readonly refillPerSec: number;
  private readonly now: () => number;
  private tokens: number;
  private lastRefillMs: number;

  constructor(opts: TokenBucketOptions = {}) {
    this.capacity = opts.capacity ?? DEFAULT_CAPACITY;
    this.refillPerSec = opts.refillPerSec ?? DEFAULT_REFILL_PER_SEC;
    if (!Number.isFinite(this.capacity) || this.capacity <= 0) {
      throw new RangeError(`capacity must be a positive finite number, got ${this.capacity}`);
    }
    if (!Number.isFinite(this.refillPerSec) || this.refillPerSec < 0) {
      throw new RangeError(
        `refillPerSec must be a non-negative finite number, got ${this.refillPerSec}`,
      );
    }
    this.now = opts.now ?? (() => Date.now());
    this.tokens = this.capacity;
    this.lastRefillMs = this.now();
  }

  private refill(): void {
    const currentMs = this.now();
    const elapsedMs = currentMs - this.lastRefillMs;
    if (elapsedMs > 0) {
      const added = (elapsedMs / 1000) * this.refillPerSec;
      this.tokens = Math.min(this.capacity, this.tokens + added);
      this.lastRefillMs = currentMs;
    }
  }

  /** Returns current available tokens after refilling up to now(). */
  available(): number {
    this.refill();
    return this.tokens;
  }

  /** Attempts to consume `cost` tokens; returns true if allowed, false if rate-limited. */
  consume(cost = 1): boolean {
    if (!Number.isFinite(cost) || cost <= 0) {
      throw new RangeError(`cost must be a positive finite number, got ${cost}`);
    }
    this.refill();
    if (this.tokens < cost) {
      return false;
    }
    this.tokens -= cost;
    return true;
  }
}

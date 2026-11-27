export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Process-local sliding-window limiter. It is intentionally simple and is not
 * suitable for a distributed deployment; multiple instances would each keep
 * their own counters.
 */
export class InMemoryRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(options: RateLimiterOptions) {
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
    this.now = options.now ?? Date.now;
  }

  consume(key: string): RateLimitDecision {
    const now = this.now();
    const cutoff = now - this.windowMs;
    const hits = (this.hits.get(key) ?? []).filter(
      (timestamp) => timestamp > cutoff,
    );

    if (hits.length >= this.maxRequests) {
      const oldest = hits[0] ?? now;
      const retryAfterMs = Math.max(oldest + this.windowMs - now, 0);
      this.hits.set(key, hits);

      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      };
    }

    hits.push(now);
    this.hits.set(key, hits);

    return {
      allowed: true,
      remaining: this.maxRequests - hits.length,
      retryAfterSeconds: 0,
    };
  }
}

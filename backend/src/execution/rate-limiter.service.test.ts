import { describe, expect, it } from "vitest";
import { InMemoryRateLimiter } from "./rate-limiter.service";

describe("InMemoryRateLimiter", () => {
  it("allows requests up to the limit and rejects the next one", () => {
    let now = 0;
    const limiter = new InMemoryRateLimiter({
      maxRequests: 2,
      windowMs: 1000,
      now: () => now,
    });

    expect(limiter.consume("client-a").allowed).toBe(true);
    expect(limiter.consume("client-a").allowed).toBe(true);

    const rejected = limiter.consume("client-a");
    expect(rejected.allowed).toBe(false);
    expect(rejected.retryAfterSeconds).toBe(1);
  });

  it("allows requests again after the window expires", () => {
    let now = 0;
    const limiter = new InMemoryRateLimiter({
      maxRequests: 1,
      windowMs: 1000,
      now: () => now,
    });

    expect(limiter.consume("client-a").allowed).toBe(true);
    expect(limiter.consume("client-a").allowed).toBe(false);

    now = 1001;
    expect(limiter.consume("client-a").allowed).toBe(true);
  });

  it("keeps separate buckets per client", () => {
    const limiter = new InMemoryRateLimiter({
      maxRequests: 1,
      windowMs: 1000,
      now: () => 0,
    });

    expect(limiter.consume("client-a").allowed).toBe(true);
    expect(limiter.consume("client-b").allowed).toBe(true);
    expect(limiter.consume("client-a").allowed).toBe(false);
  });
});

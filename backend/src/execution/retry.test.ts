import { describe, expect, it } from "vitest";
import { computeBackoffDelay, type RetryPolicy } from "./retry";

const policy: RetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 100,
  maxDelayMs: 500,
  jitterRatio: 0.2,
};

describe("computeBackoffDelay", () => {
  it("grows exponentially and respects the maximum delay", () => {
    expect(computeBackoffDelay(1, policy, () => 0.5)).toBe(100);
    expect(computeBackoffDelay(2, policy, () => 0.5)).toBe(200);
    expect(computeBackoffDelay(3, policy, () => 0.5)).toBe(400);
    expect(computeBackoffDelay(4, policy, () => 0.5)).toBe(500);
  });

  it("applies jitter within the configured ratio", () => {
    expect(computeBackoffDelay(1, policy, () => 0)).toBe(80);
    expect(computeBackoffDelay(1, policy, () => 1)).toBe(120);
  });
});

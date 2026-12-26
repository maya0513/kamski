import { describe, expect, it } from "vitest";
import { bindRateLimitEnv, createRateLimitStore } from "../server/rate-limit-store.ts";

describe("rate limit store", () => {
  it("is process scope in tests and host scope outside them", () => {
    expect(createRateLimitStore().scope).toBe("process");
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(createRateLimitStore().scope).toBe("host");
    } finally {
      process.env.NODE_ENV = previous;
    }
    expect(() => bindRateLimitEnv(undefined)).not.toThrow();
  });
});

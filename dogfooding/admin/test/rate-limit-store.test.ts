import { describe, expect, it } from "vitest";
import { bindRateLimitEnv, createRateLimitStore } from "../server/rate-limit-store.ts";

describe("rate limit store", () => {
  it("is process scope in tests and host scope outside them", () => {
    expect(createRateLimitStore({ NODE_ENV: "test" }).scope).toBe("process");
    expect(createRateLimitStore({ NODE_ENV: "production" }).scope).toBe("host");
    expect(createRateLimitStore().scope).toBe("host");
    expect(() => bindRateLimitEnv(undefined)).not.toThrow();
  });
});

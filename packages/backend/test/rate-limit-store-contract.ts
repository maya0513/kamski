import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { RateLimitStore } from "../src/index.ts";

export interface RateLimitStoreHandle {
  cleanup(): void;
  store: RateLimitStore;
}

const WINDOW = { limit: 3, now: 10_000, windowMs: 60_000 };

export function describeRateLimitStoreContract(
  label: string,
  make: () => RateLimitStoreHandle,
): void {
  describe(label, () => {
    let handle: RateLimitStoreHandle;
    beforeEach(() => {
      handle = make();
    });
    afterEach(() => {
      handle.cleanup();
    });

    it("consumes up to the limit and then blocks until the window ends", async () => {
      const { store } = handle;
      await expect(store.consume("a", WINDOW)).resolves.toEqual({
        allowed: true,
        remaining: 2,
        resetAt: 70_000,
        retryAfterMs: 0,
      });
      await expect(store.consume("a", { ...WINDOW, now: 20_000 })).resolves.toEqual({
        allowed: true,
        remaining: 1,
        resetAt: 70_000,
        retryAfterMs: 0,
      });
      await expect(store.consume("a", { ...WINDOW, now: 30_000 })).resolves.toEqual({
        allowed: true,
        remaining: 0,
        resetAt: 70_000,
        retryAfterMs: 0,
      });
      await expect(store.consume("a", { ...WINDOW, now: 40_000 })).resolves.toEqual({
        allowed: false,
        remaining: 0,
        resetAt: 70_000,
        retryAfterMs: 30_000,
      });
      await expect(store.consume("a", { ...WINDOW, now: 69_999 })).resolves.toEqual({
        allowed: false,
        remaining: 0,
        resetAt: 70_000,
        retryAfterMs: 1,
      });
      await expect(store.consume("a", { ...WINDOW, now: 70_000 })).resolves.toEqual({
        allowed: true,
        remaining: 2,
        resetAt: 130_000,
        retryAfterMs: 0,
      });
    });

    it("peeks without consuming and reports an absent or expired window as open", async () => {
      const { store } = handle;
      await expect(store.peek("missing", WINDOW)).resolves.toEqual({
        allowed: true,
        remaining: 3,
        resetAt: null,
        retryAfterMs: 0,
      });
      await store.record("a", { now: 10_000, windowMs: 60_000 });
      await expect(store.peek("a", { ...WINDOW, now: 20_000 })).resolves.toEqual({
        allowed: true,
        remaining: 2,
        resetAt: 70_000,
        retryAfterMs: 0,
      });
      await expect(store.peek("a", { ...WINDOW, now: 20_000 })).resolves.toEqual({
        allowed: true,
        remaining: 2,
        resetAt: 70_000,
        retryAfterMs: 0,
      });
      await expect(store.peek("a", { ...WINDOW, now: 70_000 })).resolves.toEqual({
        allowed: true,
        remaining: 3,
        resetAt: null,
        retryAfterMs: 0,
      });
    });

    it("records failures into the same window and blocks at the limit", async () => {
      const { store } = handle;
      await store.record("a", { now: 10_000, windowMs: 60_000 });
      await store.record("a", { now: 20_000, windowMs: 60_000 });
      await expect(store.peek("a", { ...WINDOW, now: 25_000 })).resolves.toMatchObject({
        allowed: true,
        remaining: 1,
      });
      await store.record("a", { now: 30_000, windowMs: 60_000 });
      await expect(store.peek("a", { ...WINDOW, now: 40_000 })).resolves.toEqual({
        allowed: false,
        remaining: 0,
        resetAt: 70_000,
        retryAfterMs: 30_000,
      });
      await store.record("a", { now: 70_000, windowMs: 60_000 });
      await expect(store.peek("a", { ...WINDOW, now: 70_000 })).resolves.toEqual({
        allowed: true,
        remaining: 2,
        resetAt: 130_000,
        retryAfterMs: 0,
      });
    });

    it("keeps keys independent and resets one key", async () => {
      const { store } = handle;
      await store.consume("a", WINDOW);
      await store.consume("a", WINDOW);
      await store.consume("a", WINDOW);
      await expect(store.consume("b", WINDOW)).resolves.toMatchObject({ allowed: true });
      await expect(store.consume("a", WINDOW)).resolves.toMatchObject({ allowed: false });
      await store.reset("a");
      await expect(store.consume("a", { ...WINDOW, now: 20_000 })).resolves.toEqual({
        allowed: true,
        remaining: 2,
        resetAt: 80_000,
        retryAfterMs: 0,
      });
      await store.reset("missing");
    });

    it("admits exactly the limit under concurrent consumes", async () => {
      const { store } = handle,
        decisions = await Promise.all(
          Array.from({ length: 10 }, async () => store.consume("a", WINDOW)),
        );
      expect(decisions.filter((decision) => decision.allowed)).toHaveLength(3);
      expect(decisions.filter((decision) => !decision.allowed)).toHaveLength(7);
    });

    it("rejects invalid keys and window options", async () => {
      const { store } = handle;
      await expect(store.consume("", WINDOW)).rejects.toThrow("rate limit store key");
      await expect(store.consume("x".repeat(1025), WINDOW)).rejects.toThrow("rate limit store key");
      await expect(store.peek("a", { ...WINDOW, limit: 0 })).rejects.toThrow("positive integer");
      await expect(store.consume("a", { ...WINDOW, limit: 1.5 })).rejects.toThrow(
        "positive integer",
      );
      await expect(store.record("a", { now: 0, windowMs: 0 })).rejects.toThrow("positive integer");
      await expect(store.record("a", { now: -1, windowMs: 1000 })).rejects.toThrow("timestamp");
      await expect(store.reset("")).rejects.toThrow("rate limit store key");
    });
  });
}

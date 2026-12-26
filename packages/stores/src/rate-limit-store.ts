import { createExpiryTracker } from "./expiry-tracker.ts";
import { defineDeferred, type StoreScope } from "@kamski-js/core";
import {
  assertPositiveInteger,
  assertResolvedStoreScope,
  declaredStoreScope,
} from "@kamski-js/core/internal";
import {
  consumeRateLimitWindow,
  earliestExpiry,
  peekRateLimitWindow,
  pruneRateLimitWindow,
  recordRateLimitWindow,
  type RateLimitDecision,
  type RateLimitRecordOptions,
  type RateLimitWindowOptions,
} from "./rate-limit-window.ts";

export {
  consumeRateLimitWindow,
  decisionFor,
  peekDecisionFor,
  peekRateLimitWindow,
  pruneRateLimitWindow,
  recordRateLimitWindow,
  type RateLimitDecision,
  type RateLimitRecordOptions,
  type RateLimitTransition,
  type RateLimitWindowOptions,
  type RateLimitWindowState,
} from "./rate-limit-window.ts";

export interface RateLimitStore {
  readonly scope: StoreScope;
  consume(key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision>;
  peek(key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision>;
  record(key: string, options: RateLimitRecordOptions): Promise<void>;
  reset(key: string): Promise<void>;
}

const MAX_STORE_KEY_LENGTH = 1024;

function assertStoreKey(key: string): void {
  if (typeof key !== "string") {
    throw new TypeError(
      "rate limit store key must be a non-empty string of at most 1024 characters",
    );
  }
  if (key.length === 0 || key.length > MAX_STORE_KEY_LENGTH) {
    throw new Error("rate limit store key must be a non-empty string of at most 1024 characters");
  }
}

function assertWindow(windowMs: number, now: number): void {
  assertPositiveInteger("rate limit windowMs", windowMs);
  if (typeof now !== "number") {
    throw new TypeError("rate limit now must be a finite non-negative timestamp");
  }
  if (!Number.isFinite(now) || now < 0 || !Number.isSafeInteger(Math.round(now) + windowMs)) {
    throw new Error("rate limit now must be a finite non-negative timestamp");
  }
}

export function assertRateLimitWindowOptions(options: RateLimitWindowOptions): void {
  assertPositiveInteger("rate limit limit", options.limit);
  assertWindow(options.windowMs, options.now);
}

export function assertRateLimitRecordOptions(options: RateLimitRecordOptions): void {
  assertWindow(options.windowMs, options.now);
}

export function createMemoryRateLimitStore(storeOptions?: {
  maxEntries?: number | undefined;
}): RateLimitStore {
  const maxEntries = storeOptions?.maxEntries ?? 100_000;
  assertPositiveInteger("memory rate limit store maxEntries", maxEntries);
  const windows = new Map<string, number[]>();
  const tracker = createExpiryTracker();
  const apply = (key: string, state: number[]): void => {
    if (state.length === 0) {
      windows.delete(key);
    } else {
      windows.set(key, state);
    }
  };
  const sweep = (now: number): void => {
    if (!tracker.isDue(now)) {
      return;
    }
    tracker.reset(null);
    for (const [key, state] of windows) {
      const live = pruneRateLimitWindow(state, now);
      apply(key, live);
      if (live.length > 0) {
        tracker.observe(earliestExpiry(live));
      }
    }
  };
  const commit = (
    key: string,
    args: { expiresAt: number; live: number[]; next: number[] },
  ): void => {
    const { expiresAt, live, next } = args;
    apply(key, live);
    if (live.length === 0 && windows.size >= maxEntries) {
      windows.delete(String(windows.keys().next().value));
    }
    windows.set(key, next);
    tracker.observe(expiresAt);
  };
  return {
    scope: "process",
    consume: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> => {
      assertStoreKey(key);
      assertRateLimitWindowOptions(options);
      sweep(options.now);
      const current = windows.get(key) ?? [],
        transition = consumeRateLimitWindow(current, options);
      if (transition.decision.allowed) {
        commit(key, {
          expiresAt: options.now + options.windowMs,
          live: pruneRateLimitWindow(current, options.now),
          next: transition.state,
        });
      } else {
        apply(key, transition.state);
      }
      return transition.decision;
    },
    peek: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> => {
      assertStoreKey(key);
      assertRateLimitWindowOptions(options);
      const transition = peekRateLimitWindow(windows.get(key) ?? [], options);
      apply(key, transition.state);
      return transition.decision;
    },
    record: async (key: string, options: RateLimitRecordOptions): Promise<void> => {
      assertStoreKey(key);
      assertRateLimitRecordOptions(options);
      sweep(options.now);
      const current = windows.get(key) ?? [];
      commit(key, {
        expiresAt: options.now + options.windowMs,
        live: pruneRateLimitWindow(current, options.now),
        next: recordRateLimitWindow(current, options),
      });
    },
    reset: async (key: string): Promise<void> => {
      assertStoreKey(key);
      windows.delete(key);
    },
  };
}

export interface DeferredRateLimitStore {
  bind(env: unknown): void;
  store: RateLimitStore;
}

export function defineDeferredRateLimitStore(
  init: (env: unknown) => RateLimitStore,
  options: { scope: StoreScope },
): DeferredRateLimitStore {
  const scope = declaredStoreScope(options, "defineDeferredRateLimitStore");
  const deferred = defineDeferred((env) => {
    const resolved = init(env);
    assertResolvedStoreScope("defineDeferredRateLimitStore", scope, resolved);
    return resolved;
  });
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store: {
      scope,
      consume: async (
        key: string,
        windowOptions: RateLimitWindowOptions,
      ): Promise<RateLimitDecision> => deferred.get().consume(key, windowOptions),
      peek: async (
        key: string,
        windowOptions: RateLimitWindowOptions,
      ): Promise<RateLimitDecision> => deferred.get().peek(key, windowOptions),
      record: async (key: string, recordOptions: RateLimitRecordOptions): Promise<void> => {
        await deferred.get().record(key, recordOptions);
      },
      reset: async (key: string): Promise<void> => {
        await deferred.get().reset(key);
      },
    },
  };
}

export const RATE_LIMIT_CONSUME_SQL =
  "INSERT INTO rate_limits (key, expires_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM rate_limits WHERE key = ? AND expires_at > ?) < ? RETURNING expires_at";

export const RATE_LIMIT_RECORD_SQL =
  "INSERT INTO rate_limits (key, expires_at) VALUES (?, ?) RETURNING expires_at";

export const RATE_LIMIT_STATE_SQL =
  "SELECT COUNT(*) AS count, MIN(expires_at) AS expires_at FROM rate_limits WHERE key = ? AND expires_at > ?";

export const RATE_LIMIT_EARLIEST_SQL =
  "SELECT expires_at AS earliest FROM rate_limits ORDER BY expires_at LIMIT 1";

export const RATE_LIMIT_MIGRATIONS: readonly (readonly string[])[] = [
  ["CREATE TABLE IF NOT EXISTS rate_limits (key TEXT NOT NULL, expires_at INTEGER NOT NULL)"],
  [
    "CREATE INDEX IF NOT EXISTS rate_limits_key_expires_at ON rate_limits (key, expires_at)",
    "CREATE INDEX IF NOT EXISTS rate_limits_expires_at ON rate_limits (expires_at)",
  ],
];

export function rateLimitConsumeParams(
  key: string,
  options: RateLimitWindowOptions,
): (string | number)[] {
  return [key, options.now + options.windowMs, key, options.now, options.limit];
}

export function rateLimitRecordParams(
  key: string,
  options: RateLimitRecordOptions,
): (string | number)[] {
  return [key, options.now + options.windowMs];
}

export function rateLimitStateParams(key: string, now: number): (string | number)[] {
  return [key, now];
}

export { assertStoreKey as assertRateLimitStoreKey };

export const RATE_LIMIT_DELETE_SQL = "DELETE FROM rate_limits WHERE key = ?";
export const RATE_LIMIT_SWEEP_SQL = "DELETE FROM rate_limits WHERE expires_at <= ?";

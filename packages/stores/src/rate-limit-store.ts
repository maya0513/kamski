import { createExpiryTracker } from "./expiry-tracker.ts";
import { defineDeferred } from "@kamski-js/core";
import { assertPositiveInteger } from "@kamski-js/core/internal";

export interface RateLimitWindowOptions {
  limit: number;
  now: number;
  windowMs: number;
}

export interface RateLimitRecordOptions {
  now: number;
  windowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAt: number | null;
  retryAfterMs: number;
}

export interface RateLimitStore {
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

export function decisionFor(args: {
  allowed: boolean;
  count: number;
  expiresAt: number;
  options: RateLimitWindowOptions;
}): RateLimitDecision {
  const { allowed, count, expiresAt, options } = args;
  return {
    allowed,
    remaining: Math.max(options.limit - count, 0),
    resetAt: expiresAt,
    retryAfterMs: allowed ? 0 : Math.max(expiresAt - options.now, 0),
  };
}

export function peekDecisionFor(
  count: number,
  expiresAt: number | null,
  options: RateLimitWindowOptions,
): RateLimitDecision {
  if (expiresAt === null) {
    return { allowed: true, remaining: options.limit, resetAt: null, retryAfterMs: 0 };
  }
  return decisionFor({ allowed: count < options.limit, count, expiresAt, options });
}

export type RateLimitWindowState = readonly number[];

export function pruneRateLimitWindow(state: RateLimitWindowState, now: number): number[] {
  return state.filter((expiresAt) => expiresAt > now);
}

export interface RateLimitTransition {
  decision: RateLimitDecision;
  state: number[];
}

export function consumeRateLimitWindow(
  state: RateLimitWindowState,
  options: RateLimitWindowOptions,
): RateLimitTransition {
  const live = pruneRateLimitWindow(state, options.now);
  if (live.length >= options.limit) {
    return {
      decision: decisionFor({
        allowed: false,
        count: live.length,
        expiresAt: earliestExpiry(live),
        options,
      }),
      state: live,
    };
  }
  const next = [...live, options.now + options.windowMs];
  return {
    decision: decisionFor({
      allowed: true,
      count: next.length,
      expiresAt: earliestExpiry(next),
      options,
    }),
    state: next,
  };
}

export function peekRateLimitWindow(
  state: RateLimitWindowState,
  options: RateLimitWindowOptions,
): RateLimitTransition {
  const live = pruneRateLimitWindow(state, options.now);
  return {
    decision: peekDecisionFor(
      live.length,
      live.length === 0 ? null : earliestExpiry(live),
      options,
    ),
    state: live,
  };
}

export function recordRateLimitWindow(
  state: RateLimitWindowState,
  options: RateLimitRecordOptions,
): number[] {
  return [...pruneRateLimitWindow(state, options.now), options.now + options.windowMs];
}

function earliestExpiry(live: readonly number[]): number {
  let min = live[0] as number;
  for (let index = 1; index < live.length; index += 1) {
    const expiresAt = live[index] as number;
    if (expiresAt < min) {
      min = expiresAt;
    }
  }
  return min;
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
): DeferredRateLimitStore {
  const deferred = defineDeferred(init);
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store: {
      consume: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> =>
        deferred.get().consume(key, options),
      peek: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> =>
        deferred.get().peek(key, options),
      record: async (key: string, options: RateLimitRecordOptions): Promise<void> => {
        await deferred.get().record(key, options);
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

import { ExpiryTracker } from "@kamski-js/core/internal";
import { defineDeferred } from "./env.ts";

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
  if (typeof key !== "string" || key.length === 0 || key.length > MAX_STORE_KEY_LENGTH) {
    throw new TypeError(
      "rate limit store key must be a non-empty string within the key length bound",
    );
  }
}

function assertWindow(windowMs: number, now: number): void {
  if (!Number.isInteger(windowMs) || windowMs <= 0) {
    throw new TypeError("rate limit windowMs must be a positive integer");
  }
  if (!Number.isFinite(now) || now < 0 || !Number.isSafeInteger(Math.round(now) + windowMs)) {
    throw new TypeError("rate limit now must be a finite non-negative timestamp");
  }
}

export function assertRateLimitWindowOptions(options: RateLimitWindowOptions): void {
  if (!Number.isInteger(options.limit) || options.limit <= 0) {
    throw new TypeError("rate limit limit must be a positive integer");
  }
  assertWindow(options.windowMs, options.now);
}

export function assertRateLimitRecordOptions(options: RateLimitRecordOptions): void {
  assertWindow(options.windowMs, options.now);
}

export function decisionFor(
  count: number,
  expiresAt: number,
  options: RateLimitWindowOptions,
): RateLimitDecision {
  const allowed = count <= options.limit;
  return {
    allowed,
    remaining: Math.max(options.limit - count, 0),
    resetAt: expiresAt,
    retryAfterMs: allowed ? 0 : Math.max(expiresAt - options.now, 0),
  };
}

export function peekDecisionFor(
  entry: { count: number; expiresAt: number } | undefined,
  options: RateLimitWindowOptions,
): RateLimitDecision {
  if (entry === undefined || entry.expiresAt <= options.now) {
    return { allowed: true, remaining: options.limit, resetAt: null, retryAfterMs: 0 };
  }
  const allowed = entry.count < options.limit;
  return {
    allowed,
    remaining: Math.max(options.limit - entry.count, 0),
    resetAt: entry.expiresAt,
    retryAfterMs: allowed ? 0 : entry.expiresAt - options.now,
  };
}

interface MemoryWindow {
  count: number;
  expiresAt: number;
}

export function createMemoryRateLimitStore(storeOptions?: {
  maxEntries?: number | undefined;
}): RateLimitStore {
  const maxEntries = storeOptions?.maxEntries ?? 100_000;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new TypeError("maxEntries must be a positive integer");
  }
  const windows = new Map<string, MemoryWindow>();
  const tracker = new ExpiryTracker();
  const sweep = (now: number): void => {
    if (!tracker.isDue(now)) {
      return;
    }
    tracker.reset(null);
    for (const [key, entry] of windows) {
      if (entry.expiresAt <= now) {
        windows.delete(key);
      } else {
        tracker.observe(entry.expiresAt);
      }
    }
  };
  const startWindow = (key: string, now: number, windowMs: number): MemoryWindow => {
    if (windows.size >= maxEntries) {
      windows.delete(String(windows.keys().next().value));
    }
    const entry = { count: 1, expiresAt: now + windowMs };
    windows.set(key, entry);
    tracker.observe(entry.expiresAt);
    return entry;
  };
  return {
    consume: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> => {
      assertStoreKey(key);
      assertRateLimitWindowOptions(options);
      sweep(options.now);
      const entry = windows.get(key);
      if (entry === undefined) {
        const started = startWindow(key, options.now, options.windowMs);
        return decisionFor(started.count, started.expiresAt, options);
      }
      entry.count =
        entry.count < options.limit
          ? entry.count + 1
          : Math.min(entry.count + 1, options.limit + 1);
      return decisionFor(entry.count, entry.expiresAt, options);
    },
    peek: async (key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision> => {
      assertStoreKey(key);
      assertRateLimitWindowOptions(options);
      return peekDecisionFor(windows.get(key), options);
    },
    record: async (key: string, options: RateLimitRecordOptions): Promise<void> => {
      assertStoreKey(key);
      assertRateLimitRecordOptions(options);
      sweep(options.now);
      const entry = windows.get(key);
      if (entry === undefined) {
        startWindow(key, options.now, options.windowMs);
      } else {
        entry.count += 1;
      }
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
  "INSERT INTO rate_limits (key, count, started_at, expires_at) VALUES (?, 1, ?, ?) ON CONFLICT(key) DO UPDATE SET count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE MIN(rate_limits.count + 1, ? + 1) END, started_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.started_at END, expires_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.expires_at END RETURNING count, expires_at";

export const RATE_LIMIT_RECORD_SQL =
  "INSERT INTO rate_limits (key, count, started_at, expires_at) VALUES (?, 1, ?, ?) ON CONFLICT(key) DO UPDATE SET count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END, started_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.started_at END, expires_at = CASE WHEN rate_limits.expires_at <= ? THEN ? ELSE rate_limits.expires_at END RETURNING count, expires_at";

export const RATE_LIMIT_EARLIEST_SQL =
  "SELECT expires_at AS earliest FROM rate_limits ORDER BY expires_at LIMIT 1";

export const RATE_LIMIT_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, started_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)",
  ],
  ["CREATE INDEX IF NOT EXISTS rate_limits_expires_at ON rate_limits (expires_at)"],
];

export function rateLimitConsumeParams(
  key: string,
  options: RateLimitWindowOptions,
): (string | number)[] {
  const expiresAt = options.now + options.windowMs;
  return [
    key,
    options.now,
    expiresAt,
    options.now,
    options.limit,
    options.now,
    options.now,
    options.now,
    expiresAt,
  ];
}

export function rateLimitRecordParams(
  key: string,
  options: RateLimitRecordOptions,
): (string | number)[] {
  const expiresAt = options.now + options.windowMs;
  return [
    key,
    options.now,
    expiresAt,
    options.now,
    options.now,
    options.now,
    options.now,
    expiresAt,
  ];
}

export { assertStoreKey as assertRateLimitStoreKey };

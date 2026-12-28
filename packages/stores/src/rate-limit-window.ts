export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAt: number | null;
  retryAfterMs: number;
}

export interface RateLimitWindowOptions {
  limit: number;
  now: number;
  windowMs: number;
}

export function assertRateLimitKey(key: unknown): asserts key is string {
  const message = "rate limit store key must be a non-empty string of at most 1024 characters";
  if (typeof key !== "string") {
    throw new TypeError(message);
  }
  if (key.length === 0 || key.length > 1024) {
    throw new Error(message);
  }
}

function assertPositiveInteger(name: string, value: unknown): asserts value is number {
  if (typeof value !== "number") {
    throw new TypeError(`rate limit ${name} must be a positive integer`);
  }
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`rate limit ${name} must be a positive integer`);
  }
}

export function assertRateLimitNow(now: unknown, windowMs: number): asserts now is number {
  const message = "rate limit now must be a finite non-negative timestamp";
  if (typeof now !== "number") {
    throw new TypeError(message);
  }
  if (!Number.isFinite(now) || now < 0 || now + windowMs > Number.MAX_SAFE_INTEGER) {
    throw new Error(message);
  }
}

export function assertRateLimitOptions(options: RateLimitWindowOptions): RateLimitWindowOptions {
  assertPositiveInteger("limit", options.limit);
  assertPositiveInteger("windowMs", options.windowMs);
  assertRateLimitNow(options.now, options.windowMs);
  return options;
}

export function assertRateLimitRecordOptions(options: { now: number; windowMs: number }): {
  now: number;
  windowMs: number;
} {
  assertPositiveInteger("windowMs", options.windowMs);
  assertRateLimitNow(options.now, options.windowMs);
  return options;
}

export function pruneRateLimitWindow(state: readonly number[], now: number): number[] {
  return state.filter((expiresAt) => expiresAt > now);
}

export function rateLimitDecisionFor(
  state: readonly number[],
  options: RateLimitWindowOptions,
  allowed: boolean,
): RateLimitDecision {
  const resetAt = state.length === 0 ? null : Math.min(...state);
  return {
    allowed,
    remaining: Math.max(0, options.limit - state.length),
    resetAt,
    retryAfterMs: allowed || resetAt === null ? 0 : resetAt - options.now,
  };
}

export function peekRateLimitWindow(
  state: readonly number[],
  options: RateLimitWindowOptions,
): { decision: RateLimitDecision; state: number[] } {
  const pruned = pruneRateLimitWindow(state, options.now);
  return {
    decision: rateLimitDecisionFor(pruned, options, pruned.length < options.limit),
    state: pruned,
  };
}

export function consumeRateLimitWindow(
  state: readonly number[],
  options: RateLimitWindowOptions,
): { decision: RateLimitDecision; state: number[] } {
  const pruned = pruneRateLimitWindow(state, options.now);
  if (pruned.length >= options.limit) {
    return { decision: rateLimitDecisionFor(pruned, options, false), state: pruned };
  }
  const next = [...pruned, options.now + options.windowMs].toSorted((a, b) => a - b);
  return { decision: rateLimitDecisionFor(next, options, true), state: next };
}

export function recordRateLimitWindow(
  state: readonly number[],
  options: { now: number; windowMs: number },
): number[] {
  return [...pruneRateLimitWindow(state, options.now), options.now + options.windowMs].toSorted(
    (a, b) => a - b,
  );
}

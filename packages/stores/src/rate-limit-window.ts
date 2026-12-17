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

export function earliestExpiry(live: readonly number[]): number {
  let min = live[0] as number;
  for (let index = 1; index < live.length; index += 1) {
    const expiresAt = live[index] as number;
    if (expiresAt < min) {
      min = expiresAt;
    }
  }
  return min;
}

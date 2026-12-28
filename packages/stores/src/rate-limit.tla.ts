import {
  consumeRateLimitWindow,
  peekRateLimitWindow,
  pruneRateLimitWindow,
  recordRateLimitWindow,
  type RateLimitDecision,
} from "./rate-limit-window.ts";

const LIMIT = 3,
  WINDOW_MS = 3;

let expiries: number[] = [],
  now = 0,
  decision: RateLimitDecision = peekRateLimitWindow(expiries, {
    limit: LIMIT,
    now,
    windowMs: WINDOW_MS,
  }).decision,
  decisionCount = 0;

export function consume(): void {
  const result = consumeRateLimitWindow(expiries, {
    limit: LIMIT,
    now,
    windowMs: WINDOW_MS,
  });
  ({ decision, state: expiries } = result);
  decisionCount = expiries.length;
}

export function peek(): void {
  const result = peekRateLimitWindow(expiries, {
    limit: LIMIT,
    now,
    windowMs: WINDOW_MS,
  });
  ({ decision, state: expiries } = result);
  decisionCount = expiries.length;
}

export function tick(): void {
  now += 1;
  expiries = pruneRateLimitWindow(expiries, now);
}

export function record(): void {
  expiries = recordRateLimitWindow(expiries, { now, windowMs: WINDOW_MS });
}

export function reset(): void {
  expiries = [];
}

export function decisionMatchesCount(): boolean {
  return (
    decision.remaining === Math.max(0, LIMIT - decisionCount) &&
    (decision.allowed || decisionCount >= LIMIT)
  );
}

export function expiriesSortedAndBounded(): boolean {
  return (
    expiries.length <= LIMIT &&
    expiries.every(
      (expiresAt, index) =>
        expiresAt > now &&
        expiresAt <= now + WINDOW_MS &&
        (index === 0 || (expiries[index - 1] as number) <= expiresAt),
    )
  );
}

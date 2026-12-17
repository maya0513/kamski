import {
  consumeRateLimitWindow,
  peekRateLimitWindow,
  pruneRateLimitWindow,
  recordRateLimitWindow,
} from "../packages/stores/src/rate-limit-window.ts";

const LIMIT = 3;
const WINDOW = 3;
const NOW_CAP = 6;
const RECORD_CAP = 4;

let expiries: number[] = [];
let now = 0;
let lastKind: "consume" | "none" | "peek" | "record" | "reset" | "tick" = "none";
let lastAllowed = true;
let lastCountBefore = 0;
let lastRemaining = LIMIT;

const options = (): { limit: number; now: number; windowMs: number } => ({
  limit: LIMIT,
  now,
  windowMs: WINDOW,
});

export const consume = (): void => {
  const transition = consumeRateLimitWindow(expiries, options());
  lastCountBefore = pruneRateLimitWindow(expiries, now).length;
  expiries = transition.state;
  lastKind = "consume";
  lastAllowed = transition.decision.allowed;
  lastRemaining = transition.decision.remaining;
};

export const peek = (): void => {
  const transition = peekRateLimitWindow(expiries, options());
  lastCountBefore = pruneRateLimitWindow(expiries, now).length;
  expiries = transition.state;
  lastKind = "peek";
  lastAllowed = transition.decision.allowed;
  lastRemaining = transition.decision.remaining;
};

export const record = (): void => {
  if (pruneRateLimitWindow(expiries, now).length >= RECORD_CAP) {
    return;
  }
  lastCountBefore = pruneRateLimitWindow(expiries, now).length;
  expiries = recordRateLimitWindow(expiries, { now, windowMs: WINDOW });
  lastKind = "record";
  lastAllowed = true;
  lastRemaining = Math.max(LIMIT - expiries.length, 0);
};

export const tick = (): void => {
  if (now >= NOW_CAP) {
    return;
  }
  now += 1;
  lastKind = "tick";
};

export const reset = (): void => {
  expiries = [];
  lastKind = "reset";
};

export const decisionMatchesCount = (): boolean =>
  (lastKind !== "consume" && lastKind !== "peek") ||
  (lastAllowed === lastCountBefore < LIMIT &&
    lastRemaining ===
      Math.max(LIMIT - (lastCountBefore + (lastKind === "consume" && lastAllowed ? 1 : 0)), 0));

export const expiriesSortedAndBounded = (): boolean =>
  expiries.length <= RECORD_CAP &&
  expiries.every(
    (expiresAt, index) =>
      expiresAt <= now + WINDOW && (index === 0 || expiries[index - 1]! <= expiresAt),
  );

const sameExpiries = (left: readonly number[], right: readonly number[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);

/** @always */
export const transitionsAreExact = (before: { expiries: number[]; now: number }): boolean => {
  if (lastKind === "tick") {
    return now === before.now + 1 && sameExpiries(expiries, before.expiries);
  }
  if (now !== before.now) {
    return false;
  }
  const live = pruneRateLimitWindow(before.expiries, before.now);
  if (lastKind === "peek") {
    return sameExpiries(expiries, live);
  }
  if (lastKind === "consume" && !lastAllowed) {
    return sameExpiries(expiries, live);
  }
  if (lastKind === "consume" || lastKind === "record") {
    return sameExpiries(expiries, [...live, before.now + WINDOW]);
  }
  if (lastKind === "reset") {
    return expiries.length === 0;
  }
  return true;
};

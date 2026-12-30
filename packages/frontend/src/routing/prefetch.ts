import { isRecord } from "../config-helpers.ts";

export interface PrefetchDeclaration {
  freshFor: string;
  on: "intent";
}

const FRESH_FOR = /^(?<amount>\d+)(?<unit>ms|s|m)$/u;
export const MAX_PREFETCH_FRESH_MS = 300_000;

export function prefetchFreshMs(freshFor: string): number | null {
  const match = FRESH_FOR.exec(freshFor);
  if (match === null) {
    return null;
  }
  const amount = Number(match.groups?.amount);
  const unit = match.groups?.unit;
  let factor = 60_000;
  if (unit === "ms") {
    factor = 1;
  } else if (unit === "s") {
    factor = 1000;
  }
  const ms = amount * factor;
  return ms > 0 && ms <= MAX_PREFETCH_FRESH_MS ? ms : null;
}

export function assertPrefetchValue(pattern: string, value: unknown): PrefetchDeclaration {
  if (!isRecord(value)) {
    throw new TypeError(
      `page ${pattern} must declare prefetch as { on: "intent", freshFor: "30s" }`,
    );
  }
  for (const key of Object.keys(value)) {
    if (key !== "on" && key !== "freshFor") {
      throw new Error(
        `page ${pattern} prefetch has an unknown field "${key}": known fields are on, freshFor`,
      );
    }
  }
  if (value.on !== "intent") {
    throw new TypeError(
      `page ${pattern} must declare prefetch on "intent": prefetch starts on hover, focus, or touch, never from the viewport`,
    );
  }
  if (typeof value.freshFor !== "string" || prefetchFreshMs(value.freshFor) === null) {
    throw new TypeError(
      `page ${pattern} must declare prefetch freshFor as a duration such as "500ms", "30s", or "2m", at most 5m`,
    );
  }
  return { freshFor: value.freshFor, on: "intent" };
}

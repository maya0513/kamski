export interface ExpiryTracker {
  isDue(now: number): boolean;
  observe(expiry: number | undefined): void;
  reset(value: unknown): void;
}

export function expiryObserved(earliest: number, expiry: number | undefined): number {
  return expiry === undefined ? earliest : Math.min(earliest, expiry);
}

export function expiryDue(earliest: number, now: number): boolean {
  return earliest <= now;
}

export function expiryReset(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
}

export function createExpiryTracker(): ExpiryTracker {
  let earliest = Number.POSITIVE_INFINITY;
  return {
    isDue: (now) => expiryDue(earliest, now),
    observe: (expiry): void => {
      earliest = expiryObserved(earliest, expiry);
    },
    reset: (value): void => {
      earliest = expiryReset(value);
    },
  };
}

export function earliestFromD1Batch(
  results: readonly { results: readonly Record<string, unknown>[] }[],
): number | undefined {
  const earliest = results.at(-1)?.results[0]?.earliest;
  return typeof earliest === "number" && Number.isFinite(earliest) ? earliest : undefined;
}

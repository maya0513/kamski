export type ExpiryState = number;

export function expiryObserved(state: ExpiryState, expiresAt: number | undefined): ExpiryState {
  return expiresAt !== undefined && expiresAt < state ? expiresAt : state;
}

export function expiryDue(state: ExpiryState, now: number): boolean {
  return state <= now;
}

export function expiryReset(earliest: unknown): ExpiryState {
  return typeof earliest === "number" ? earliest : Number.POSITIVE_INFINITY;
}

export interface ExpiryTracker {
  isDue(now: number): boolean;
  observe(expiresAt: number | undefined): void;
  reset(earliest: unknown): void;
}

export function createExpiryTracker(): ExpiryTracker {
  let state: ExpiryState = Number.POSITIVE_INFINITY;
  return {
    isDue: (now: number): boolean => expiryDue(state, now),
    observe: (expiresAt: number | undefined): void => {
      state = expiryObserved(state, expiresAt);
    },
    reset: (earliest: unknown): void => {
      state = expiryReset(earliest);
    },
  };
}

export function earliestFromD1Batch(
  results: readonly { results: readonly Record<string, unknown>[] }[],
): unknown {
  return results.at(-1)?.results[0]?.earliest;
}

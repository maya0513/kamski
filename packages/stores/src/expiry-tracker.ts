export class ExpiryTracker {
  private earliest = Number.POSITIVE_INFINITY;

  public isDue(now: number): boolean {
    return this.earliest <= now;
  }

  public observe(expiresAt: number | undefined): void {
    if (expiresAt !== undefined && expiresAt < this.earliest) {
      this.earliest = expiresAt;
    }
  }

  public reset(earliest: unknown): void {
    this.earliest = typeof earliest === "number" ? earliest : Number.POSITIVE_INFINITY;
  }
}

export function earliestFromD1Batch(
  results: readonly { results: readonly Record<string, unknown>[] }[],
): unknown {
  return results.at(-1)?.results[0]?.earliest;
}

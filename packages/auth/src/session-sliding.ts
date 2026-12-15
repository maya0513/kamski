export interface SlidingExpirationOptions {
  renewWithinSeconds?: number | undefined;
  maxLifetimeSeconds?: number | undefined;
}

export interface ResolvedSlidingExpiration {
  renewWithinMs: number;
  maxLifetimeMs: number | undefined;
  ttlSeconds: number;
}

export function resolveSlidingExpiration(
  sliding: boolean | SlidingExpirationOptions | undefined,
  ttlSeconds: number | undefined,
): ResolvedSlidingExpiration | undefined {
  if (sliding === undefined || sliding === false) {
    return undefined;
  }
  if (ttlSeconds === undefined || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new TypeError("slidingExpiration requires a positive ttlSeconds");
  }
  const renewWithinSeconds =
    sliding === true ? ttlSeconds / 2 : (sliding.renewWithinSeconds ?? ttlSeconds / 2);
  if (
    !Number.isFinite(renewWithinSeconds) ||
    renewWithinSeconds <= 0 ||
    renewWithinSeconds >= ttlSeconds
  ) {
    throw new TypeError(
      "slidingExpiration renewWithinSeconds must be greater than 0 and less than ttlSeconds",
    );
  }
  const maxLifetimeSeconds = sliding === true ? undefined : sliding.maxLifetimeSeconds;
  if (
    maxLifetimeSeconds !== undefined &&
    (!Number.isFinite(maxLifetimeSeconds) || maxLifetimeSeconds <= ttlSeconds)
  ) {
    throw new TypeError("slidingExpiration maxLifetimeSeconds must be greater than ttlSeconds");
  }
  return {
    maxLifetimeMs: maxLifetimeSeconds === undefined ? undefined : maxLifetimeSeconds * 1000,
    renewWithinMs: renewWithinSeconds * 1000,
    ttlSeconds,
  };
}

function sessionCreatedAtMs(id: string): number | undefined {
  const dot = id.indexOf(".");
  if (dot <= 0 || dot === id.length - 1) {
    return undefined;
  }
  const prefix = id.slice(0, dot);
  if (!/^\d+$/u.test(prefix)) {
    return undefined;
  }
  const createdAt = Number(prefix);
  return Number.isSafeInteger(createdAt) && createdAt > 0 ? createdAt : undefined;
}

export function capRemainingMs(id: string, capMs: number): number {
  const createdAt = sessionCreatedAtMs(id);
  return createdAt === undefined ? 0 : createdAt + capMs - Date.now();
}

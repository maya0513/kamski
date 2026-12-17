export interface SlidingExpirationOptions {
  renewWithinSeconds?: number | undefined;
  maxLifetimeSeconds?: number | undefined;
}

export interface ResolvedSlidingExpiration {
  renewWithinMs: number;
  maxLifetimeMs: number | undefined;
  ttlSeconds: number;
}

function assertSlidingTtl(ttlSeconds: number | undefined): number {
  if (ttlSeconds !== undefined && typeof ttlSeconds !== "number") {
    throw new TypeError("slidingExpiration requires a positive ttlSeconds");
  }
  if (ttlSeconds === undefined || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error("slidingExpiration requires a positive ttlSeconds");
  }
  return ttlSeconds;
}

export function resolveSlidingExpiration(
  sliding: boolean | SlidingExpirationOptions | undefined,
  ttlSeconds: number | undefined,
): ResolvedSlidingExpiration | undefined {
  if (sliding === undefined || sliding === false) {
    return undefined;
  }
  const ttl = assertSlidingTtl(ttlSeconds);
  const renewWithinSeconds = sliding === true ? ttl / 2 : (sliding.renewWithinSeconds ?? ttl / 2);
  if (typeof renewWithinSeconds !== "number") {
    throw new TypeError(
      "slidingExpiration renewWithinSeconds must be greater than 0 and less than ttlSeconds",
    );
  }
  if (
    !Number.isFinite(renewWithinSeconds) ||
    renewWithinSeconds <= 0 ||
    renewWithinSeconds >= ttl
  ) {
    throw new Error(
      "slidingExpiration renewWithinSeconds must be greater than 0 and less than ttlSeconds",
    );
  }
  const maxLifetimeSeconds = sliding === true ? undefined : sliding.maxLifetimeSeconds;
  if (maxLifetimeSeconds !== undefined && typeof maxLifetimeSeconds !== "number") {
    throw new TypeError("slidingExpiration maxLifetimeSeconds must be greater than ttlSeconds");
  }
  if (
    maxLifetimeSeconds !== undefined &&
    (!Number.isFinite(maxLifetimeSeconds) || maxLifetimeSeconds <= ttl)
  ) {
    throw new Error("slidingExpiration maxLifetimeSeconds must be greater than ttlSeconds");
  }
  return {
    maxLifetimeMs: maxLifetimeSeconds === undefined ? undefined : maxLifetimeSeconds * 1000,
    renewWithinMs: renewWithinSeconds * 1000,
    ttlSeconds: ttl,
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

export function capRemainingMsAt(id: string, capMs: number, now: number): number {
  const createdAt = sessionCreatedAtMs(id);
  return createdAt === undefined ? 0 : createdAt + capMs - now;
}

export function capRemainingMs(id: string, capMs: number): number {
  return capRemainingMsAt(id, capMs, Date.now());
}

export type SessionReadDecision =
  | { kind: "cap-exceeded" }
  | { kind: "keep" }
  | { kind: "renew"; ttlSeconds: number };

export function sessionReadDecision(args: {
  alreadyRenewed: boolean;
  expiresAt: number | undefined;
  now: number;
  remainingMs: number | undefined;
  sliding: ResolvedSlidingExpiration | undefined;
}): SessionReadDecision {
  const { alreadyRenewed, expiresAt, now, remainingMs, sliding } = args;
  if (remainingMs !== undefined && remainingMs <= 0) {
    return { kind: "cap-exceeded" };
  }
  if (
    sliding === undefined ||
    expiresAt === undefined ||
    expiresAt - now > sliding.renewWithinMs ||
    alreadyRenewed
  ) {
    return { kind: "keep" };
  }
  return {
    kind: "renew",
    ttlSeconds:
      remainingMs === undefined
        ? sliding.ttlSeconds
        : Math.min(sliding.ttlSeconds, remainingMs / 1000),
  };
}

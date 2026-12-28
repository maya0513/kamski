export interface SlidingExpirationOptions {
  maxLifetimeSeconds?: number | undefined;
  renewWithinSeconds?: number | undefined;
}

export interface ResolvedSlidingExpiration {
  maxLifetimeMs: number | undefined;
  renewWithinMs: number;
  ttlSeconds: number;
}

export function resolveSlidingExpiration(
  sliding: boolean | SlidingExpirationOptions | undefined,
  ttlSeconds: number | undefined,
): ResolvedSlidingExpiration | undefined {
  if (sliding === undefined || sliding === false) {
    return undefined;
  }
  const options = sliding === true ? {} : sliding;
  if (ttlSeconds === undefined) {
    throw new Error("slidingExpiration requires a positive ttlSeconds");
  }
  if (typeof ttlSeconds !== "number") {
    throw new TypeError("slidingExpiration requires a positive ttlSeconds");
  }
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error("slidingExpiration requires a positive ttlSeconds");
  }
  const renewWithinSeconds = options.renewWithinSeconds ?? ttlSeconds / 2;
  if (
    typeof renewWithinSeconds !== "number" ||
    !(renewWithinSeconds > 0) ||
    !(renewWithinSeconds < ttlSeconds)
  ) {
    const message =
      "slidingExpiration renewWithinSeconds must be greater than 0 and less than ttlSeconds";
    if (typeof renewWithinSeconds !== "number") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  const { maxLifetimeSeconds } = options;
  if (
    maxLifetimeSeconds !== undefined &&
    (typeof maxLifetimeSeconds !== "number" ||
      !Number.isFinite(maxLifetimeSeconds) ||
      !(maxLifetimeSeconds > ttlSeconds))
  ) {
    const message = "slidingExpiration maxLifetimeSeconds must be greater than ttlSeconds";
    if (typeof maxLifetimeSeconds !== "number") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  return {
    maxLifetimeMs: maxLifetimeSeconds === undefined ? undefined : maxLifetimeSeconds * 1000,
    renewWithinMs: renewWithinSeconds * 1000,
    ttlSeconds,
  };
}

export function capRemainingMsAt(sessionId: string, maxLifetimeMs: number, now: number): number {
  const dot = sessionId.indexOf("."),
    prefix = dot === -1 ? "" : sessionId.slice(0, dot),
    suffix = dot === -1 ? "" : sessionId.slice(dot + 1);
  if (!/^[0-9]+$/u.test(prefix) || suffix === "") {
    return 0;
  }
  const createdAt = Number(prefix);
  if (!Number.isSafeInteger(createdAt) || createdAt === 0) {
    return 0;
  }
  return createdAt + maxLifetimeMs - now;
}

export function capRemainingMs(sessionId: string, maxLifetimeMs: number): number {
  return capRemainingMsAt(sessionId, maxLifetimeMs, Date.now());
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
  if (args.remainingMs !== undefined && args.remainingMs <= 0) {
    return { kind: "cap-exceeded" };
  }
  if (
    args.sliding === undefined ||
    args.alreadyRenewed ||
    args.expiresAt === undefined ||
    args.expiresAt - args.now > args.sliding.renewWithinMs
  ) {
    return { kind: "keep" };
  }
  const ttlSeconds =
    args.remainingMs === undefined
      ? args.sliding.ttlSeconds
      : Math.min(args.sliding.ttlSeconds, args.remainingMs / 1000);
  return { kind: "renew", ttlSeconds };
}

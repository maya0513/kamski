import { sessionReadDecision } from "./session-sliding.ts";

const ttlMs = 2000,
  maxLifetimeMs = 5000,
  sliding = { maxLifetimeMs, renewWithinMs: 1000, ttlSeconds: 2 };

let now = 0,
  createdAt = 0,
  expiresAt: number | undefined,
  present = false;

function write(): void {
  const remainingMs = createdAt + maxLifetimeMs - now;
  expiresAt = Math.min(now + ttlMs, createdAt + maxLifetimeMs);
  if (remainingMs <= 0) {
    present = false;
    expiresAt = undefined;
  }
}

export function create(): void {
  createdAt = now;
  present = true;
  write();
}

export function read(alreadyRenewed: boolean): void {
  if (!present || expiresAt === undefined) {
    return;
  }
  if (expiresAt <= now) {
    present = false;
    expiresAt = undefined;
    return;
  }
  const decision = sessionReadDecision({
    alreadyRenewed,
    expiresAt,
    now,
    remainingMs: createdAt + maxLifetimeMs - now,
    sliding,
  });
  if (decision.kind === "cap-exceeded") {
    present = false;
    expiresAt = undefined;
  } else if (decision.kind === "renew") {
    expiresAt = now + decision.ttlSeconds * 1000;
  }
}

export function tick(): void {
  now += 1000;
}

export function update(): void {
  if (present) {
    write();
  }
}

export function rotate(): void {
  if (present) {
    write();
  }
}

export function destroy(): void {
  present = false;
  expiresAt = undefined;
}

export function expiryWithinCap(): boolean {
  return expiresAt === undefined || expiresAt <= createdAt + maxLifetimeMs;
}

import { capRemainingMsAt, sessionReadDecision } from "../packages/auth/src/session-sliding.ts";
import {
  liveSessionEntry,
  sessionEntryAfterSet,
  sessionEntryAfterUpdate,
} from "../packages/stores/src/session-entry.ts";

const TTL_SECONDS = 2;
const RENEW_WITHIN_MS = 1000;
const MAX_LIFETIME_MS = 5000;
const NOW_CAP = 6;
const ID_CAP = 2;
const EPOCH_OFFSET = 100_000;

let present = false;
let expiresAt = -1;
let createdAt = -1;
let idGeneration = 0;
let now = 0;
let lastKind: "create" | "destroy" | "none" | "read" | "rotate" | "tick" | "update" = "none";
let lastReadReturned = false;

const entry = (): { data: number; expiresAt: number } | undefined =>
  present ? { data: idGeneration, expiresAt: expiresAt * 1000 } : undefined;

const remainingMs = (): number =>
  capRemainingMsAt(
    `${EPOCH_OFFSET + createdAt * 1000}.session`,
    MAX_LIFETIME_MS,
    EPOCH_OFFSET + now * 1000,
  );

const sliding = {
  maxLifetimeMs: MAX_LIFETIME_MS,
  renewWithinMs: RENEW_WITHIN_MS,
  ttlSeconds: TTL_SECONDS,
};

const issue = (): void => {
  const next = sessionEntryAfterSet(idGeneration, now * 1000, { ttlSeconds: TTL_SECONDS });
  present = true;
  createdAt = now;
  expiresAt = (next.expiresAt as number) / 1000;
};

export const create = (): void => {
  if (present || idGeneration >= ID_CAP) {
    return;
  }
  idGeneration += 1;
  issue();
  lastKind = "create";
};

export const read = (alreadyRenewed: boolean): void => {
  lastKind = "read";
  const live = liveSessionEntry(entry(), now * 1000);
  if (live === undefined) {
    present = false;
    lastReadReturned = false;
    return;
  }
  const decision = sessionReadDecision({
    alreadyRenewed,
    expiresAt: live.expiresAt,
    now: now * 1000,
    remainingMs: remainingMs(),
    sliding,
  });
  if (decision.kind === "cap-exceeded") {
    present = false;
    lastReadReturned = false;
    return;
  }
  if (decision.kind === "renew") {
    const transition = sessionEntryAfterUpdate(entry(), {
      data: idGeneration,
      now: now * 1000,
      options: { ttlSeconds: decision.ttlSeconds },
    });
    if (!transition.updated || transition.entry === undefined) {
      present = false;
      lastReadReturned = false;
      return;
    }
    expiresAt = (transition.entry.expiresAt as number) / 1000;
  }
  lastReadReturned = true;
};

export const rotate = (): void => {
  if (idGeneration >= ID_CAP) {
    return;
  }
  idGeneration += 1;
  issue();
  lastKind = "rotate";
};

export const destroy = (): void => {
  present = false;
  lastKind = "destroy";
};

export const update = (): void => {
  lastKind = "update";
  if (!present) {
    return;
  }
  const remaining = remainingMs();
  if (remaining <= 0) {
    present = false;
    return;
  }
  const transition = sessionEntryAfterUpdate(entry(), {
    data: idGeneration,
    now: now * 1000,
    options: { ttlSeconds: Math.min(TTL_SECONDS, remaining / 1000) },
  });
  if (transition.updated && transition.entry !== undefined) {
    expiresAt = (transition.entry.expiresAt as number) / 1000;
  } else {
    present = false;
  }
};

export const tick = (): void => {
  if (now >= NOW_CAP) {
    return;
  }
  now += 1;
  lastKind = "tick";
};

export const expiryWithinCap = (): boolean =>
  !present || (expiresAt > createdAt && expiresAt * 1000 <= createdAt * 1000 + MAX_LIFETIME_MS);

/** @always */
export const transitionsAreExact = (before: {
  createdAt: number;
  expiresAt: number;
  idGeneration: number;
  now: number;
  present: boolean;
}): boolean => {
  if (lastKind === "destroy") {
    return !present;
  }
  if (lastKind === "tick") {
    return now === before.now + 1 && present === before.present;
  }
  if (now !== before.now) {
    return false;
  }
  if (lastKind === "create" || lastKind === "rotate") {
    return present && createdAt === now && idGeneration === before.idGeneration + 1;
  }
  if (lastKind === "update" && !before.present) {
    return !present;
  }
  if (lastKind === "read") {
    const remainingBefore = (before.createdAt * 1000 + MAX_LIFETIME_MS - before.now * 1000) / 1000;
    const wasLive = before.present && before.expiresAt > before.now && remainingBefore > 0;
    return lastReadReturned === wasLive && (wasLive || !present);
  }
  return true;
};

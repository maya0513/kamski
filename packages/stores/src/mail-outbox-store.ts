import type { StoreScope } from "@kamski-js/core";
import { assertPositiveInteger, errorMessage, isStoreScope } from "@kamski-js/core/internal";

export type MailOutboxAtomicity = "single-process" | "transactional";

export type MailOutboxStatus = "cancelled" | "dead" | "pending" | "sent";

export type MailOutboxBodyRetention = "clear-on-sent" | "clear-on-terminal" | "retain";

export interface MailOutboxMessage {
  body: string;
  idempotencyKey: string;
  recipient: string;
  subject: string;
}

export interface MailOutboxEntry {
  attempts: number;
  body: string | null;
  createdAt: number;
  id: string;
  idempotencyKey: string;
  lastError: string | null;
  leaseExpiresAt: number | null;
  nextAttemptAt: number | null;
  recipient: string;
  sentAt: number | null;
  status: MailOutboxStatus;
  subject: string;
}

export interface ClaimedMailOutboxEntry {
  entry: MailOutboxEntry & { body: string };
  leaseToken: string;
}

export interface MailOutboxClaim {
  claimed: ClaimedMailOutboxEntry[];
  corrupt: string[];
}

export type MailOutboxInsertResult =
  | { id: string; kind: "duplicate"; status: MailOutboxStatus }
  | { id: string; kind: "inserted" };

export type MailOutboxClaimOutcome =
  | { kind: "cancelled" }
  | { error: string; kind: "failed"; nextAttemptAt: number | null }
  | { kind: "sent" };

export interface MailOutboxStore {
  readonly atomicity: MailOutboxAtomicity;
  readonly scope: StoreScope;
  cancelPending(idempotencyKey: string, clearBody: boolean, now: number): Promise<boolean>;
  claimDue(now: number, limit: number, leaseMs: number): Promise<MailOutboxClaim>;
  completeClaim(
    id: string,
    leaseToken: string,
    outcome: MailOutboxClaimOutcome,
    clearBody: boolean,
    now: number,
  ): Promise<boolean>;
  insertIfAbsent(message: MailOutboxMessage, now: number): Promise<MailOutboxInsertResult>;
  list(): Promise<MailOutboxEntry[]>;
  requeue(idempotencyKey: string, now: number): Promise<boolean>;
}

export interface MailOutboxPolicy {
  backoffBaseMs: number;
  backoffMaxMs: number;
  bodyRetention: MailOutboxBodyRetention;
  leaseMs: number;
  maxAttempts: number;
}

export type MailSender = (mail: MailOutboxMessage) => Promise<void>;

export type MailOutboxGuard = (
  entry: MailOutboxEntry & { body: string },
) => Promise<"cancel" | "send"> | "cancel" | "send";

export interface MailOutboxRelayResult {
  attempted: number;
  cancelled: number;
  corrupt: number;
  dead: number;
  failed: number;
  leaseLost: number;
  sent: number;
}

const STORE_METHODS = [
  "cancelPending",
  "claimDue",
  "completeClaim",
  "insertIfAbsent",
  "list",
  "requeue",
] as const;

export function assertMailOutboxStore(value: unknown): MailOutboxStore {
  const store = value as Partial<MailOutboxStore> | null;
  if (
    store === null ||
    typeof store !== "object" ||
    (store.atomicity !== "transactional" && store.atomicity !== "single-process") ||
    !isStoreScope(store.scope) ||
    STORE_METHODS.some((method) => typeof store[method] !== "function")
  ) {
    throw new TypeError(
      'mail outbox store must declare atomicity "transactional" or "single-process" and scope "process", "host", or "shared", and provide cancelPending, claimDue, completeClaim, insertIfAbsent, list, and requeue; a store that cannot claim atomically is not accepted',
    );
  }
  return store as MailOutboxStore;
}

export function assertMailOutboxMessage(message: MailOutboxMessage): void {
  for (const field of ["body", "idempotencyKey", "recipient", "subject"] as const) {
    if (typeof message[field] !== "string" || message[field].length === 0) {
      throw new TypeError(`mail outbox message ${field} must be a non-empty string`);
    }
  }
  if (message.idempotencyKey.length > 512) {
    throw new TypeError("mail outbox message idempotencyKey must be at most 512 characters");
  }
}

export function assertMailOutboxNow(now: number): void {
  if (!Number.isInteger(now) || now < 0) {
    throw new TypeError("mail outbox time must be a non-negative integer millisecond timestamp");
  }
}

export function defineMailOutboxPolicy(policy: MailOutboxPolicy): Readonly<MailOutboxPolicy> {
  assertPositiveInteger("mail outbox policy maxAttempts", policy.maxAttempts);
  assertPositiveInteger("mail outbox policy leaseMs", policy.leaseMs);
  assertPositiveInteger("mail outbox policy backoffBaseMs", policy.backoffBaseMs);
  assertPositiveInteger("mail outbox policy backoffMaxMs", policy.backoffMaxMs);
  if (policy.backoffMaxMs < policy.backoffBaseMs) {
    throw new Error("mail outbox policy backoffMaxMs must be at least backoffBaseMs");
  }
  const retentions: readonly MailOutboxBodyRetention[] = [
    "clear-on-sent",
    "clear-on-terminal",
    "retain",
  ];
  if (!retentions.includes(policy.bodyRetention)) {
    throw new TypeError(
      'mail outbox policy bodyRetention must be "clear-on-sent", "clear-on-terminal", or "retain"',
    );
  }
  return Object.freeze({ ...policy });
}

export function mailOutboxRetryDelayMs(policy: MailOutboxPolicy, attempts: number): number {
  assertPositiveInteger("mail outbox attempts", attempts);
  return Math.min(policy.backoffBaseMs * 2 ** (attempts - 1), policy.backoffMaxMs);
}

function clearBodyFor(policy: MailOutboxPolicy, outcome: MailOutboxClaimOutcome): boolean {
  if (outcome.kind === "sent") {
    return policy.bodyRetention !== "retain";
  }
  if (outcome.kind === "failed" && outcome.nextAttemptAt !== null) {
    return false;
  }
  return policy.bodyRetention === "clear-on-terminal";
}

export async function relayMailOutbox(
  storeValue: MailOutboxStore,
  send: MailSender,
  policyValue: MailOutboxPolicy,
  options: { guard?: MailOutboxGuard; limit?: number; now?: number } = {},
): Promise<MailOutboxRelayResult> {
  const store = assertMailOutboxStore(storeValue),
    policy = defineMailOutboxPolicy(policyValue),
    now = options.now ?? Date.now(),
    limit = options.limit ?? 20;
  assertMailOutboxNow(now);
  assertPositiveInteger("mail outbox relay limit", limit);
  const claim = await store.claimDue(now, limit, policy.leaseMs),
    result: MailOutboxRelayResult = {
      attempted: 0,
      cancelled: 0,
      corrupt: claim.corrupt.length,
      dead: 0,
      failed: 0,
      leaseLost: 0,
      sent: 0,
    };
  for (const { entry, leaseToken } of claim.claimed) {
    result.attempted += 1;
    let outcome: MailOutboxClaimOutcome;
    try {
      const decision = options.guard === undefined ? "send" : await options.guard(entry);
      if (decision === "cancel") {
        outcome = { kind: "cancelled" };
      } else {
        await send({
          body: entry.body,
          idempotencyKey: entry.idempotencyKey,
          recipient: entry.recipient,
          subject: entry.subject,
        });
        outcome = { kind: "sent" };
      }
    } catch (error) {
      const exhausted = entry.attempts >= policy.maxAttempts;
      outcome = {
        error: errorMessage(error),
        kind: "failed",
        nextAttemptAt: exhausted ? null : now + mailOutboxRetryDelayMs(policy, entry.attempts),
      };
    }
    const completed = await store.completeClaim(
      entry.id,
      leaseToken,
      outcome,
      clearBodyFor(policy, outcome),
      now,
    );
    if (!completed) {
      result.leaseLost += 1;
    } else if (outcome.kind === "sent") {
      result.sent += 1;
    } else if (outcome.kind === "cancelled") {
      result.cancelled += 1;
    } else if (outcome.nextAttemptAt === null) {
      result.dead += 1;
    } else {
      result.failed += 1;
    }
  }
  if (claim.corrupt.length > 0) {
    throw new Error(
      `mail outbox relay quarantined ${claim.corrupt.length} corrupt row(s) as dead letters and processed the rest of the claim (${result.sent} sent, ${result.cancelled} cancelled, ${result.failed} failed, ${result.dead} dead, ${result.leaseLost} lease-lost): ${claim.corrupt.join("; ")}`,
    );
  }
  return result;
}

interface MemoryEntry extends MailOutboxEntry {
  leaseToken: string | null;
}

function publicEntry(entry: MemoryEntry): MailOutboxEntry {
  const { leaseToken: _leaseToken, ...rest } = entry;
  return { ...rest };
}

function applyClaimOutcome(
  entry: MemoryEntry,
  outcome: MailOutboxClaimOutcome,
  clearBody: boolean,
  now: number,
): void {
  entry.leaseExpiresAt = null;
  entry.leaseToken = null;
  if (clearBody) {
    entry.body = null;
  }
  if (outcome.kind === "sent") {
    entry.status = "sent";
    entry.sentAt = now;
    entry.nextAttemptAt = null;
    entry.lastError = null;
  } else if (outcome.kind === "cancelled") {
    entry.status = "cancelled";
    entry.nextAttemptAt = null;
  } else {
    entry.lastError = outcome.error;
    entry.nextAttemptAt = outcome.nextAttemptAt;
    entry.status = outcome.nextAttemptAt === null ? "dead" : "pending";
  }
}

export function createMemoryMailOutboxStore(
  options: { maxEntries?: number } = {},
): MailOutboxStore {
  const maxEntries = options.maxEntries ?? 100_000;
  assertPositiveInteger("memory mail outbox store maxEntries", maxEntries);
  const entries: MemoryEntry[] = [];
  const byKey = (key: string): MemoryEntry | undefined =>
    entries.find((entry) => entry.idempotencyKey === key);
  return {
    atomicity: "single-process",
    scope: "process",
    cancelPending: async (idempotencyKey, clearBody, now): Promise<boolean> => {
      assertMailOutboxNow(now);
      const entry = byKey(idempotencyKey);
      if (
        entry?.status !== "pending" ||
        (entry.leaseExpiresAt !== null && entry.leaseExpiresAt > now)
      ) {
        return false;
      }
      entry.status = "cancelled";
      entry.nextAttemptAt = null;
      entry.leaseExpiresAt = null;
      entry.leaseToken = null;
      if (clearBody) {
        entry.body = null;
      }
      return true;
    },
    claimDue: async (now, limit, leaseMs): Promise<MailOutboxClaim> => {
      assertMailOutboxNow(now);
      assertPositiveInteger("mail outbox claim limit", limit);
      assertPositiveInteger("mail outbox claim leaseMs", leaseMs);
      const claimed: ClaimedMailOutboxEntry[] = [];
      for (const entry of entries) {
        if (claimed.length >= limit) {
          break;
        }
        if (
          entry.status === "pending" &&
          entry.body !== null &&
          entry.nextAttemptAt !== null &&
          entry.nextAttemptAt <= now &&
          (entry.leaseExpiresAt === null || entry.leaseExpiresAt <= now)
        ) {
          entry.attempts += 1;
          entry.leaseExpiresAt = now + leaseMs;
          entry.leaseToken = crypto.randomUUID();
          claimed.push({
            entry: publicEntry(entry) as MailOutboxEntry & { body: string },
            leaseToken: entry.leaseToken,
          });
        }
      }
      return { claimed, corrupt: [] };
    },
    completeClaim: async (id, leaseToken, outcome, clearBody, now): Promise<boolean> => {
      assertMailOutboxNow(now);
      const entry = entries.find((candidate) => candidate.id === id);
      if (entry?.status !== "pending" || entry.leaseToken !== leaseToken) {
        return false;
      }
      applyClaimOutcome(entry, outcome, clearBody, now);
      return true;
    },
    insertIfAbsent: async (message, now): Promise<MailOutboxInsertResult> => {
      assertMailOutboxMessage(message);
      assertMailOutboxNow(now);
      const existing = byKey(message.idempotencyKey);
      if (existing !== undefined) {
        return { id: existing.id, kind: "duplicate", status: existing.status };
      }
      if (entries.length >= maxEntries) {
        throw new Error(`memory mail outbox store is full at ${maxEntries} entries`);
      }
      const entry: MemoryEntry = {
        attempts: 0,
        body: message.body,
        createdAt: now,
        id: crypto.randomUUID(),
        idempotencyKey: message.idempotencyKey,
        lastError: null,
        leaseExpiresAt: null,
        leaseToken: null,
        nextAttemptAt: now,
        recipient: message.recipient,
        sentAt: null,
        status: "pending",
        subject: message.subject,
      };
      entries.push(entry);
      return { id: entry.id, kind: "inserted" };
    },
    list: async (): Promise<MailOutboxEntry[]> => entries.map((entry) => publicEntry(entry)),
    requeue: async (idempotencyKey, now): Promise<boolean> => {
      assertMailOutboxNow(now);
      const entry = byKey(idempotencyKey);
      if (entry?.status !== "dead" || entry.body === null) {
        return false;
      }
      entry.status = "pending";
      entry.nextAttemptAt = now;
      entry.leaseExpiresAt = null;
      entry.leaseToken = null;
      return true;
    },
  };
}

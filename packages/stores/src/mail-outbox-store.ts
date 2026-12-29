import type { StoreScope } from "@kamski-js/core";
import { assertStoreShape } from "./session-store.ts";

export interface MailOutboxMessage {
  body: string;
  html?: string;
  idempotencyKey: string;
  recipient: string;
  subject: string;
}

export type MailOutboxStatus = "cancelled" | "dead" | "pending" | "sent";

export interface MailOutboxEntry {
  attempts: number;
  body: string | null;
  createdAt: number;
  html: string | null;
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

export type MailOutboxOutcome =
  | { kind: "cancelled" }
  | { kind: "sent" }
  | { error: string; kind: "failed"; nextAttemptAt: number | null };

export interface MailOutboxClaim {
  entry: MailOutboxEntry;
  leaseToken: string;
}

export interface MailOutboxStore {
  readonly atomicity: "single-process" | "transactional";
  readonly scope: StoreScope;
  cancelPending(idempotencyKey: string, clearBody: boolean, now: number): Promise<boolean>;
  claimDue(
    now: number,
    limit: number,
    leaseMs: number,
  ): Promise<{ claimed: MailOutboxClaim[]; corrupt: string[] }>;
  completeClaim(
    id: string,
    leaseToken: string,
    outcome: MailOutboxOutcome,
    clearBody: boolean,
    now: number,
  ): Promise<boolean>;
  insertIfAbsent(
    message: MailOutboxMessage,
    now: number,
  ): Promise<{ id: string; kind: "duplicate" | "inserted"; status: MailOutboxStatus }>;
  list(): Promise<MailOutboxEntry[]>;
  requeue(idempotencyKey: string, now: number): Promise<boolean>;
}

export type MailSender = (message: MailOutboxMessage) => Promise<void> | void;

export interface MailOutboxPolicy {
  backoffBaseMs: number;
  backoffMaxMs: number;
  bodyRetention: "clear-on-sent" | "clear-on-terminal" | "retain";
  leaseMs: number;
  maxAttempts: number;
}

export function assertMailOutboxMessage(message: MailOutboxMessage): MailOutboxMessage {
  for (const field of ["body", "idempotencyKey", "recipient", "subject"] as const) {
    const value = message[field];
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(`mail outbox message ${field} must be a non-empty string`);
    }
  }
  if (
    message.html !== undefined &&
    (typeof message.html !== "string" || message.html.length === 0)
  ) {
    throw new Error("mail outbox message html must be a non-empty string");
  }
  if (message.idempotencyKey.length > 512) {
    throw new Error("mail outbox message idempotencyKey must be at most 512 characters");
  }
  return message;
}

export function assertMailOutboxTime(now: unknown): asserts now is number {
  if (typeof now !== "number" || !Number.isInteger(now) || now < 0) {
    throw new Error("mail outbox time must be a non-negative integer millisecond timestamp");
  }
}

export function assertMailOutboxClaimOptions(limit: unknown, leaseMs: unknown): void {
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0) {
    throw new Error("mail outbox claim limit must be a positive integer");
  }
  if (typeof leaseMs !== "number" || !Number.isInteger(leaseMs) || leaseMs <= 0) {
    throw new Error("mail outbox claim leaseMs must be a positive integer");
  }
}

export function defineMailOutboxPolicy(policy: MailOutboxPolicy): MailOutboxPolicy {
  for (const field of ["backoffBaseMs", "backoffMaxMs", "leaseMs", "maxAttempts"] as const) {
    const value = policy[field];
    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
      throw new Error(`mail outbox policy ${field} must be a positive integer`);
    }
  }
  if (policy.backoffMaxMs < policy.backoffBaseMs) {
    throw new Error("mail outbox policy backoffMaxMs must be at least backoffBaseMs");
  }
  const retention: string = policy.bodyRetention;
  if (!new Set(["clear-on-sent", "clear-on-terminal", "retain"]).has(retention)) {
    throw new Error(
      'mail outbox policy bodyRetention must be "clear-on-terminal", "clear-on-sent", or "retain"',
    );
  }
  return Object.freeze({ ...policy });
}

export function mailOutboxRetryDelayMs(policy: MailOutboxPolicy, attempts: number): number {
  if (!Number.isInteger(attempts) || attempts <= 0) {
    throw new Error("mail outbox attempts must be a positive integer");
  }
  return Math.min(policy.backoffMaxMs, policy.backoffBaseMs * 2 ** (attempts - 1));
}

export function assertMailOutboxStore(value: unknown): MailOutboxStore {
  assertStoreShape(
    value,
    'mail outbox store must declare atomicity "transactional" or "single-process" and scope "process", "host", or "shared": a store that cannot claim atomically is not accepted',
    ["cancelPending", "claimDue", "completeClaim", "insertIfAbsent", "list", "requeue"],
  );
  const { atomicity } = value as Record<string, unknown>;
  if (atomicity !== "transactional" && atomicity !== "single-process") {
    throw new Error(
      'mail outbox store must declare atomicity "transactional" or "single-process" and scope "process", "host", or "shared": a store that cannot claim atomically is not accepted',
    );
  }
  return value as MailOutboxStore;
}

export function createMemoryMailOutboxStore(
  options: { maxEntries?: number } = {},
): MailOutboxStore {
  const maxEntries = options.maxEntries ?? 10_000;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error("memory mail outbox store maxEntries must be a positive integer");
  }
  const entries: MailOutboxEntry[] = [],
    leases = new Map<string, string>();
  const byKey = (key: string): MailOutboxEntry | undefined =>
    entries.find((entry) => entry.idempotencyKey === key);
  return {
    atomicity: "single-process",
    cancelPending: async (idempotencyKey, clearBody, now): Promise<boolean> => {
      assertMailOutboxTime(now);
      const entry = byKey(idempotencyKey);
      if (entry === undefined) {
        return false;
      }
      if (
        entry.status !== "pending" ||
        (entry.leaseExpiresAt !== null && entry.leaseExpiresAt > now)
      ) {
        return false;
      }
      entry.status = "cancelled";
      entry.leaseExpiresAt = null;
      if (clearBody) {
        entry.body = null;
        entry.html = null;
      }
      leases.delete(entry.id);
      return true;
    },
    claimDue: async (
      now,
      limit,
      leaseMs,
    ): Promise<{ claimed: MailOutboxClaim[]; corrupt: string[] }> => {
      assertMailOutboxTime(now);
      assertMailOutboxClaimOptions(limit, leaseMs);
      const claimed: MailOutboxClaim[] = [];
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
          const leaseToken = crypto.randomUUID();
          entry.attempts += 1;
          entry.leaseExpiresAt = now + leaseMs;
          leases.set(entry.id, leaseToken);
          claimed.push({ entry: { ...entry }, leaseToken });
        }
      }
      return { claimed, corrupt: [] };
    },
    completeClaim: async (id, leaseToken, outcome, clearBody, now): Promise<boolean> => {
      assertMailOutboxTime(now);
      const entry = entries.find((candidate) => candidate.id === id);
      if (entry === undefined) {
        return false;
      }
      if (
        entry.status !== "pending" ||
        leases.get(id) !== leaseToken ||
        entry.leaseExpiresAt === null ||
        entry.leaseExpiresAt <= now
      ) {
        return false;
      }
      leases.delete(id);
      entry.leaseExpiresAt = null;
      if (clearBody) {
        entry.body = null;
        entry.html = null;
      }
      if (outcome.kind === "sent") {
        entry.status = "sent";
        entry.sentAt = now;
        entry.lastError = null;
        entry.nextAttemptAt = null;
      } else if (outcome.kind === "cancelled") {
        entry.status = "cancelled";
        entry.nextAttemptAt = null;
      } else {
        entry.lastError = outcome.error;
        entry.nextAttemptAt = outcome.nextAttemptAt;
        entry.status = outcome.nextAttemptAt === null ? "dead" : "pending";
      }
      return true;
    },
    insertIfAbsent: async (
      message,
      now,
    ): Promise<{ id: string; kind: "duplicate" | "inserted"; status: MailOutboxStatus }> => {
      assertMailOutboxMessage(message);
      assertMailOutboxTime(now);
      const existing = byKey(message.idempotencyKey);
      if (existing !== undefined) {
        return { id: existing.id, kind: "duplicate", status: existing.status };
      }
      if (entries.length >= maxEntries) {
        throw new Error(
          `memory mail outbox store is full at ${maxEntries} entries: relay or cancel entries before inserting more`,
        );
      }
      const entry: MailOutboxEntry = {
        attempts: 0,
        body: message.body,
        createdAt: now,
        html: message.html ?? null,
        id: crypto.randomUUID(),
        idempotencyKey: message.idempotencyKey,
        lastError: null,
        leaseExpiresAt: null,
        nextAttemptAt: now,
        recipient: message.recipient,
        sentAt: null,
        status: "pending",
        subject: message.subject,
      };
      entries.push(entry);
      return { id: entry.id, kind: "inserted", status: entry.status };
    },
    list: async () => entries.map((entry) => structuredClone(entry)),
    requeue: async (idempotencyKey, now): Promise<boolean> => {
      assertMailOutboxTime(now);
      const entry = byKey(idempotencyKey);
      if (entry === undefined) {
        return false;
      }
      if (entry.status !== "dead" || entry.body === null) {
        return false;
      }
      entry.status = "pending";
      entry.leaseExpiresAt = null;
      entry.nextAttemptAt = now;
      return true;
    },
    scope: "process",
  };
}

export interface MailOutboxRelayResult {
  attempted: number;
  cancelled: number;
  corrupt: number;
  dead: number;
  failed: number;
  leaseLost: number;
  sent: number;
}

export async function relayMailOutbox(
  store: MailOutboxStore,
  send: MailSender,
  policyInput: MailOutboxPolicy,
  options: {
    guard?(
      entry: MailOutboxEntry,
    ): "cancel" | "send" | undefined | Promise<"cancel" | "send" | undefined>;
    limit?: number;
    now?: number;
  } = {},
): Promise<MailOutboxRelayResult> {
  assertMailOutboxStore(store);
  const policy = defineMailOutboxPolicy(policyInput),
    now = options.now ?? Date.now(),
    limit = options.limit ?? 100;
  assertMailOutboxTime(now);
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error("mail outbox relay limit must be a positive integer");
  }
  const { claimed, corrupt } = await store.claimDue(now, limit, policy.leaseMs),
    result: MailOutboxRelayResult = {
      attempted: claimed.length,
      cancelled: 0,
      corrupt: corrupt.length,
      dead: 0,
      failed: 0,
      leaseLost: 0,
      sent: 0,
    };
  for (const { entry, leaseToken } of claimed) {
    let outcome: MailOutboxOutcome,
      clearBody = false,
      count: "cancelled" | "dead" | "failed" | "sent";
    try {
      const guarded = options.guard === undefined ? undefined : await options.guard(entry);
      if (guarded === "cancel") {
        outcome = { kind: "cancelled" };
        clearBody = policy.bodyRetention === "clear-on-terminal";
        count = "cancelled";
      } else {
        await send({
          body: entry.body as string,
          ...(entry.html === null ? {} : { html: entry.html }),
          idempotencyKey: entry.idempotencyKey,
          recipient: entry.recipient,
          subject: entry.subject,
        });
        outcome = { kind: "sent" };
        clearBody = policy.bodyRetention !== "retain";
        count = "sent";
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (entry.attempts >= policy.maxAttempts) {
        outcome = { error: message, kind: "failed", nextAttemptAt: null };
        clearBody = policy.bodyRetention === "clear-on-terminal";
        count = "dead";
      } else {
        outcome = {
          error: message,
          kind: "failed",
          nextAttemptAt: now + mailOutboxRetryDelayMs(policy, entry.attempts),
        };
        count = "failed";
      }
    }
    const completed = await store.completeClaim(entry.id, leaseToken, outcome, clearBody, now);
    if (completed) {
      result[count] += 1;
    } else {
      result.leaseLost += 1;
    }
  }
  if (corrupt.length > 0) {
    throw new Error(
      `mail outbox relay quarantined ${corrupt.length} corrupt row(s) as dead letters and processed the rest of the claim (${result.sent} sent, ${result.cancelled} cancelled, ${result.failed} failed, ${result.dead} dead, ${result.leaseLost} lease-lost): ${corrupt.join("; ")}`,
    );
  }
  return result;
}

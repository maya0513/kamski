import { assertKnownKeys, assertPositiveInteger } from "./assert.ts";
import { defineDeferred } from "./env.ts";
import { isRecord } from "./record.ts";
import {
  assertResolvedStoreScope,
  declaredStoreScope,
  isStoreScope,
  type StoreScope,
} from "./store-scope.ts";

export interface JobIdempotencyPolicy {
  onPayloadMismatch: "duplicate" | "reject";
  retainCompletedMs: number;
  retainPendingMs: number;
  scope: "job" | "queue";
}

export interface JobDedupeRecord {
  expiresAt: number;
  fingerprint: string;
  id: string;
}

export type JobDedupeClaim = { kind: "claimed" } | { kind: "duplicate"; record: JobDedupeRecord };

export interface JobDedupeStore {
  readonly scope: StoreScope;
  claim(key: string, record: JobDedupeRecord, now: number): Promise<JobDedupeClaim>;
  complete(key: string, id: string, retainUntil: number, now: number): Promise<void>;
  peek(key: string, now: number): Promise<JobDedupeRecord | null>;
  release(key: string, id: string): Promise<void>;
}

export interface DeferredJobDedupeStore {
  bind(env: unknown): void;
  store: JobDedupeStore;
}

const MAX_RETENTION_MS = 2_592_000_000;

export function assertJobIdempotencyPolicy(
  name: string,
  value: unknown,
): JobIdempotencyPolicy | null {
  if (value === undefined) {
    return null;
  }
  if (!isRecord(value)) {
    throw new TypeError(
      `job "${name}" idempotency must declare { scope, retainPendingMs, retainCompletedMs, onPayloadMismatch }`,
    );
  }
  assertKnownKeys({
    allowed: ["onPayloadMismatch", "retainCompletedMs", "retainPendingMs", "scope"],
    value,
    where: `job "${name}" idempotency`,
  });
  if (value.scope !== "job" && value.scope !== "queue") {
    throw new Error(`job "${name}" idempotency scope must be "job" or "queue"`);
  }
  if (
    !Number.isInteger(value.retainPendingMs) ||
    (value.retainPendingMs as number) < 1 ||
    (value.retainPendingMs as number) > MAX_RETENTION_MS
  ) {
    throw new Error(
      `job "${name}" idempotency retainPendingMs must be an integer from 1 to ${MAX_RETENTION_MS}`,
    );
  }
  if (
    !Number.isInteger(value.retainCompletedMs) ||
    (value.retainCompletedMs as number) < 0 ||
    (value.retainCompletedMs as number) > MAX_RETENTION_MS
  ) {
    throw new Error(
      `job "${name}" idempotency retainCompletedMs must be an integer from 0 to ${MAX_RETENTION_MS}`,
    );
  }
  if (value.onPayloadMismatch !== "reject" && value.onPayloadMismatch !== "duplicate") {
    throw new Error(`job "${name}" idempotency onPayloadMismatch must be "reject" or "duplicate"`);
  }
  return Object.freeze({
    onPayloadMismatch: value.onPayloadMismatch,
    retainCompletedMs: value.retainCompletedMs as number,
    retainPendingMs: value.retainPendingMs as number,
    scope: value.scope,
  });
}

export function assertJobDedupeStore(value: unknown): JobDedupeStore | null {
  if (value === undefined) {
    return null;
  }
  if (
    !isRecord(value) ||
    typeof value.claim !== "function" ||
    typeof value.complete !== "function" ||
    typeof value.peek !== "function" ||
    typeof value.release !== "function" ||
    !isStoreScope(value.scope)
  ) {
    throw new TypeError(
      'defineJobs dedupeStore must be a job dedupe store with claim, peek, complete, and release, declaring scope "process", "host", or "shared" naming how widely its state is shared',
    );
  }
  return value as unknown as JobDedupeStore;
}

export function dedupeStoreKey(policy: JobIdempotencyPolicy, name: string, key: string): string {
  return policy.scope === "job" ? `job\0${name}\0${key}` : `queue\0${key}`;
}

export function dedupeFingerprint(
  policy: JobIdempotencyPolicy,
  name: string,
  canonicalPayload: string,
): string {
  return policy.scope === "job" ? canonicalPayload : `${name}\0${canonicalPayload}`;
}

export function assertDedupeStoreArgs(key: string, id: string, fingerprint: string): void {
  if (typeof key !== "string" || key === "" || key.length > 1024) {
    throw new Error("job dedupe store key must be a non-empty string of at most 1024 characters");
  }
  if (typeof id !== "string" || id === "") {
    throw new Error("job dedupe store id must be a non-empty string");
  }
  if (typeof fingerprint !== "string" || fingerprint === "") {
    throw new Error("job dedupe store fingerprint must be a non-empty string");
  }
}

export function createMemoryJobDedupeStore(options: { maxEntries?: number } = {}): JobDedupeStore {
  const maxEntries = options.maxEntries ?? 100_000;
  assertPositiveInteger("memory job dedupe store maxEntries", maxEntries);
  const records = new Map<string, JobDedupeRecord>();
  const live = (key: string, now: number): JobDedupeRecord | null => {
    const record = records.get(key);
    if (record === undefined) {
      return null;
    }
    if (record.expiresAt <= now) {
      records.delete(key);
      return null;
    }
    return record;
  };
  return {
    scope: "process",
    claim: async (key, record, now): Promise<JobDedupeClaim> => {
      assertDedupeStoreArgs(key, record.id, record.fingerprint);
      const existing = live(key, now);
      if (existing !== null) {
        return { kind: "duplicate", record: existing };
      }
      if (records.size >= maxEntries) {
        for (const [candidate, entry] of records) {
          if (entry.expiresAt <= now) {
            records.delete(candidate);
          }
        }
      }
      if (records.size >= maxEntries) {
        records.delete(String(records.keys().next().value));
      }
      records.set(key, { ...record });
      return { kind: "claimed" };
    },
    complete: async (key, id, retainUntil, now): Promise<void> => {
      const record = records.get(key);
      if (record === undefined || record.id !== id) {
        return;
      }
      if (retainUntil <= now) {
        records.delete(key);
      } else {
        records.set(key, { ...record, expiresAt: retainUntil });
      }
    },
    peek: async (key, now): Promise<JobDedupeRecord | null> => live(key, now),
    release: async (key, id): Promise<void> => {
      const record = records.get(key);
      if (record?.id === id) {
        records.delete(key);
      }
    },
  };
}

export function defineDeferredJobDedupeStore(
  init: (env: unknown) => JobDedupeStore,
  options: { scope: StoreScope },
): DeferredJobDedupeStore {
  const scope = declaredStoreScope(options, "defineDeferredJobDedupeStore");
  const deferred = defineDeferred((env) => {
    const resolved = init(env);
    assertResolvedStoreScope("defineDeferredJobDedupeStore", scope, resolved);
    return resolved;
  });
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store: {
      scope,
      claim: async (key, record, now): Promise<JobDedupeClaim> =>
        deferred.get().claim(key, record, now),
      complete: async (key, id, retainUntil, now): Promise<void> => {
        await deferred.get().complete(key, id, retainUntil, now);
      },
      peek: async (key, now): Promise<JobDedupeRecord | null> => deferred.get().peek(key, now),
      release: async (key, id): Promise<void> => {
        await deferred.get().release(key, id);
      },
    },
  };
}

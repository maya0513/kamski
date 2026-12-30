import { assertKnownKeys } from "./assert.ts";
import { defineDeferred, type BindableDeferred } from "./env.ts";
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

export function assertJobIdempotencyPolicy(name: string, policy: unknown): JobIdempotencyPolicy {
  if (typeof policy !== "object" || policy === null || Array.isArray(policy)) {
    throw new TypeError(`job "${name}" idempotency must declare a policy object`);
  }
  assertKnownKeys({
    allowed: ["onPayloadMismatch", "retainCompletedMs", "retainPendingMs", "scope"],
    value: policy,
    where: `job "${name}" idempotency`,
  });
  const scope: unknown = Reflect.get(policy, "scope");
  const onPayloadMismatch: unknown = Reflect.get(policy, "onPayloadMismatch");
  const retainPendingMs: unknown = Reflect.get(policy, "retainPendingMs");
  const retainCompletedMs: unknown = Reflect.get(policy, "retainCompletedMs");
  if (scope !== "job" && scope !== "queue") {
    throw new Error(`job "${name}" idempotency scope must be "job" or "queue"`);
  }
  if (onPayloadMismatch !== "reject" && onPayloadMismatch !== "duplicate") {
    throw new Error(`job "${name}" idempotency onPayloadMismatch must be "reject" or "duplicate"`);
  }
  if (
    typeof retainPendingMs !== "number" ||
    !Number.isInteger(retainPendingMs) ||
    retainPendingMs < 1 ||
    retainPendingMs > 2_592_000_000
  ) {
    throw new Error(
      `job "${name}" idempotency retainPendingMs must be an integer from 1 to 2592000000`,
    );
  }
  if (
    typeof retainCompletedMs !== "number" ||
    !Number.isInteger(retainCompletedMs) ||
    retainCompletedMs < 0 ||
    retainCompletedMs > 2_592_000_000
  ) {
    throw new Error(
      `job "${name}" idempotency retainCompletedMs must be an integer from 0 to 2592000000`,
    );
  }
  return Object.freeze({ onPayloadMismatch, retainCompletedMs, retainPendingMs, scope });
}

export function dedupeStoreKey(policy: JobIdempotencyPolicy, name: string, key: string): string {
  return policy.scope === "job" ? `job\0${name}\0${key}` : `queue\0${key}`;
}

export function dedupeFingerprint(
  policy: JobIdempotencyPolicy,
  name: string,
  fingerprint: string,
): string {
  return policy.scope === "job" ? fingerprint : `${name}\0${fingerprint}`;
}

export function assertDedupeStoreArgs(key: string, id: string, fingerprint: string): void {
  if (typeof key !== "string" || key === "" || key.length > 1024) {
    throw new TypeError(
      "job dedupe store key must be a non-empty string of at most 1024 characters",
    );
  }
  if (typeof id !== "string" || id === "") {
    throw new TypeError("job dedupe store id must be a non-empty string");
  }
  if (typeof fingerprint !== "string" || fingerprint === "") {
    throw new TypeError("job dedupe store fingerprint must be a non-empty string");
  }
}

function isJobDedupeStore(value: object): value is JobDedupeStore {
  return typeof Reflect.get(value, "claim") === "function";
}

export function assertJobDedupeStore(value: unknown): JobDedupeStore | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (
    typeof value !== "object" ||
    !isJobDedupeStore(value) ||
    !isStoreScope(Reflect.get(value, "scope")) ||
    typeof Reflect.get(value, "claim") !== "function" ||
    typeof Reflect.get(value, "peek") !== "function" ||
    typeof Reflect.get(value, "complete") !== "function" ||
    typeof Reflect.get(value, "release") !== "function"
  ) {
    throw new TypeError(
      'defineJobs dedupeStore must be a job dedupe store with claim, peek, complete, and release, declaring scope "process", "host", or "shared"',
    );
  }
  return value;
}

export function createMemoryJobDedupeStore(options?: { maxEntries?: number }): JobDedupeStore {
  const maxEntries = options?.maxEntries ?? 10_000;
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new Error("memory job dedupe store maxEntries must be a positive integer");
  }
  const records = new Map<string, JobDedupeRecord>();
  const makeRoom = (now: number): void => {
    if (records.size < maxEntries) {
      return;
    }
    for (const [key, record] of records) {
      if (record.expiresAt <= now) {
        records.delete(key);
      }
    }
    const excess = records.size - maxEntries + 1;
    const earliest = [...records.entries()]
      .toSorted((a, b) => a[1].expiresAt - b[1].expiresAt)
      .slice(0, Math.max(0, excess));
    for (const [key] of earliest) {
      records.delete(key);
    }
  };
  return {
    scope: "process",
    async claim(key: string, record: JobDedupeRecord, now: number): Promise<JobDedupeClaim> {
      assertDedupeStoreArgs(key, record.id, record.fingerprint);
      const existing = records.get(key);
      if (existing !== undefined && existing.expiresAt > now) {
        return { kind: "duplicate", record: { ...existing } };
      }
      if (existing === undefined) {
        makeRoom(now);
      }
      records.set(key, { ...record });
      return { kind: "claimed" };
    },
    async complete(key: string, id: string, retainUntil: number, now: number): Promise<void> {
      const existing = records.get(key);
      if (existing === undefined || existing.id !== id) {
        return;
      }
      if (retainUntil <= now) {
        records.delete(key);
        return;
      }
      existing.expiresAt = retainUntil;
    },
    async peek(key: string, now: number): Promise<JobDedupeRecord | null> {
      const existing = records.get(key);
      if (existing === undefined) {
        return null;
      }
      if (existing.expiresAt <= now) {
        records.delete(key);
        return null;
      }
      return { ...existing };
    },
    async release(key: string, id: string): Promise<void> {
      if (records.get(key)?.id === id) {
        records.delete(key);
      }
    },
  };
}

export interface DeferredJobDedupeStore<Env = unknown> extends BindableDeferred<Env> {
  readonly store: JobDedupeStore;
}

export function defineDeferredJobDedupeStore<Env = unknown>(
  init: (env: Env | undefined) => JobDedupeStore,
  options: { scope: StoreScope },
): DeferredJobDedupeStore<Env> {
  const scope = declaredStoreScope(options, "defineDeferredJobDedupeStore");
  const deferred = defineDeferred<JobDedupeStore, Env>((env) => {
    const store = init(env);
    assertResolvedStoreScope("defineDeferredJobDedupeStore", scope, store);
    return store;
  });
  const store: JobDedupeStore = {
    scope,
    claim: async (key, record, now) => deferred.get().claim(key, record, now),
    complete: async (key, id, retainUntil, now) =>
      deferred.get().complete(key, id, retainUntil, now),
    peek: async (key, now) => deferred.get().peek(key, now),
    release: async (key, id) => deferred.get().release(key, id),
  };
  return {
    bind(env: Env, bindOptions?: { production?: boolean }): void {
      deferred.bind(env, bindOptions);
    },
    store,
  };
}

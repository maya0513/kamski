import { defineDeferred, type BindableDeferred } from "./env.ts";
import {
  assertResolvedStoreScope,
  declaredStoreScope,
  isStoreScope,
  type StoreScope,
} from "./store-scope.ts";

export interface StoredEndpointResponse {
  body: string;
  headers: readonly (readonly [string, string])[];
  status: number;
}

export interface EndpointIdempotencyRecord {
  expiresAt: number;
  fingerprint: string;
  id: string;
  response: StoredEndpointResponse | null;
}

export type EndpointIdempotencyClaim =
  | { kind: "claimed" }
  | { kind: "duplicate"; record: EndpointIdempotencyRecord };

export interface EndpointIdempotencyStore {
  readonly scope: StoreScope;
  claim(
    key: string,
    record: { expiresAt: number; fingerprint: string; id: string },
    now: number,
  ): Promise<EndpointIdempotencyClaim>;
  complete(
    key: string,
    id: string,
    response: StoredEndpointResponse,
    retainUntil: number,
    now: number,
  ): Promise<void>;
  peek(key: string, now: number): Promise<EndpointIdempotencyRecord | null>;
  release(key: string, id: string): Promise<void>;
}

export function assertEndpointIdempotencyStoreArgs(
  key: string,
  id: string,
  fingerprint: string,
): void {
  if (typeof key !== "string" || key === "" || key.length > 1024) {
    throw new TypeError(
      "endpoint idempotency store key must be a non-empty string of at most 1024 characters",
    );
  }
  if (typeof id !== "string" || id === "") {
    throw new TypeError("endpoint idempotency store id must be a non-empty string");
  }
  if (typeof fingerprint !== "string" || fingerprint === "") {
    throw new TypeError("endpoint idempotency store fingerprint must be a non-empty string");
  }
}

export function assertStoredEndpointResponse(response: StoredEndpointResponse): void {
  const candidate: unknown = response;
  const status: unknown =
    typeof candidate === "object" && candidate !== null
      ? Reflect.get(candidate, "status")
      : undefined;
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    typeof status !== "number" ||
    !Number.isInteger(status) ||
    status < 100 ||
    status > 599
  ) {
    throw new TypeError("stored endpoint response must declare an integer status from 100 to 599");
  }
  if (typeof Reflect.get(candidate, "body") !== "string") {
    throw new TypeError("stored endpoint response must declare a string body");
  }
  const headers: unknown = Reflect.get(candidate, "headers");
  if (
    !Array.isArray(headers) ||
    headers.some(
      (header) =>
        !Array.isArray(header) ||
        header.length !== 2 ||
        typeof header[0] !== "string" ||
        header[0] === "" ||
        typeof header[1] !== "string",
    )
  ) {
    throw new TypeError("stored endpoint response headers must be [name, value] pairs");
  }
}

export function isEndpointIdempotencyStore(value: unknown): value is EndpointIdempotencyStore {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    isStoreScope(Reflect.get(value, "scope")) &&
    typeof Reflect.get(value, "claim") === "function" &&
    typeof Reflect.get(value, "complete") === "function" &&
    typeof Reflect.get(value, "peek") === "function" &&
    typeof Reflect.get(value, "release") === "function"
  );
}

function copyRecord(record: EndpointIdempotencyRecord): EndpointIdempotencyRecord {
  return {
    expiresAt: record.expiresAt,
    fingerprint: record.fingerprint,
    id: record.id,
    response:
      record.response === null
        ? null
        : {
            body: record.response.body,
            headers: record.response.headers.map(([name, value]) => [name, value] as const),
            status: record.response.status,
          },
  };
}

export function createMemoryEndpointIdempotencyStore(options?: {
  maxEntries?: number;
}): EndpointIdempotencyStore {
  const maxEntries = options?.maxEntries ?? 10_000;
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new Error("memory endpoint idempotency store maxEntries must be a positive integer");
  }
  const records = new Map<string, EndpointIdempotencyRecord>();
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
    async claim(
      key: string,
      record: { expiresAt: number; fingerprint: string; id: string },
      now: number,
    ): Promise<EndpointIdempotencyClaim> {
      assertEndpointIdempotencyStoreArgs(key, record.id, record.fingerprint);
      const existing = records.get(key);
      if (existing !== undefined && existing.expiresAt > now) {
        return { kind: "duplicate", record: copyRecord(existing) };
      }
      if (existing === undefined) {
        makeRoom(now);
      }
      records.set(key, { ...record, response: null });
      return { kind: "claimed" };
    },
    async complete(
      key: string,
      id: string,
      response: StoredEndpointResponse,
      retainUntil: number,
      now: number,
    ): Promise<void> {
      assertStoredEndpointResponse(response);
      const existing = records.get(key);
      if (existing === undefined || existing.id !== id) {
        return;
      }
      if (retainUntil <= now) {
        records.delete(key);
        return;
      }
      existing.expiresAt = retainUntil;
      existing.response = {
        body: response.body,
        headers: response.headers.map(([name, value]) => [name, value] as const),
        status: response.status,
      };
    },
    async peek(key: string, now: number): Promise<EndpointIdempotencyRecord | null> {
      const existing = records.get(key);
      if (existing === undefined) {
        return null;
      }
      if (existing.expiresAt <= now) {
        records.delete(key);
        return null;
      }
      return copyRecord(existing);
    },
    async release(key: string, id: string): Promise<void> {
      if (records.get(key)?.id === id) {
        records.delete(key);
      }
    },
  };
}

export interface DeferredEndpointIdempotencyStore<Env = unknown> extends BindableDeferred<Env> {
  readonly store: EndpointIdempotencyStore;
}

export function defineDeferredEndpointIdempotencyStore<Env = unknown>(
  init: (env: Env | undefined) => EndpointIdempotencyStore,
  options: { scope: StoreScope },
): DeferredEndpointIdempotencyStore<Env> {
  const scope = declaredStoreScope(options, "defineDeferredEndpointIdempotencyStore");
  const deferred = defineDeferred<EndpointIdempotencyStore, Env>((env) => {
    const store = init(env);
    assertResolvedStoreScope("defineDeferredEndpointIdempotencyStore", scope, store);
    return store;
  });
  const store: EndpointIdempotencyStore = {
    scope,
    claim: async (key, record, now) => deferred.get().claim(key, record, now),
    complete: async (key, id, response, retainUntil, now) =>
      deferred.get().complete(key, id, response, retainUntil, now),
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

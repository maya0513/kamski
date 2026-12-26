import { assertPositiveInteger } from "./assert.ts";
import { defineDeferred } from "./env.ts";
import { isRecord } from "./record.ts";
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
    record: Omit<EndpointIdempotencyRecord, "response">,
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

export interface DeferredEndpointIdempotencyStore {
  bind(env: unknown): void;
  store: EndpointIdempotencyStore;
}

export function isEndpointIdempotencyStore(value: unknown): value is EndpointIdempotencyStore {
  return (
    isRecord(value) &&
    typeof value.claim === "function" &&
    typeof value.complete === "function" &&
    typeof value.peek === "function" &&
    typeof value.release === "function" &&
    isStoreScope(value.scope)
  );
}

export function assertEndpointIdempotencyStoreArgs(
  key: string,
  id: string,
  fingerprint: string,
): void {
  if (typeof key !== "string" || key === "" || key.length > 1024) {
    throw new Error(
      "endpoint idempotency store key must be a non-empty string of at most 1024 characters",
    );
  }
  if (typeof id !== "string" || id === "") {
    throw new Error("endpoint idempotency store id must be a non-empty string");
  }
  if (typeof fingerprint !== "string" || fingerprint === "") {
    throw new Error("endpoint idempotency store fingerprint must be a non-empty string");
  }
}

export function assertStoredEndpointResponse(response: StoredEndpointResponse): void {
  if (
    !isRecord(response) ||
    !Number.isInteger(response.status) ||
    response.status < 100 ||
    response.status > 599 ||
    typeof response.body !== "string" ||
    !Array.isArray(response.headers) ||
    !(response.headers as readonly unknown[]).every(
      (header) =>
        Array.isArray(header) &&
        header.length === 2 &&
        typeof header[0] === "string" &&
        header[0] !== "" &&
        typeof header[1] === "string",
    )
  ) {
    throw new Error(
      "endpoint idempotency store response must declare an integer status from 100 to 599, a string body, and headers as [name, value] pairs",
    );
  }
}

function copyResponse(response: StoredEndpointResponse): StoredEndpointResponse {
  return {
    body: response.body,
    headers: response.headers.map((header): readonly [string, string] => [header[0], header[1]]),
    status: response.status,
  };
}

function copyRecord(record: EndpointIdempotencyRecord): EndpointIdempotencyRecord {
  return {
    expiresAt: record.expiresAt,
    fingerprint: record.fingerprint,
    id: record.id,
    response: record.response === null ? null : copyResponse(record.response),
  };
}

export function createMemoryEndpointIdempotencyStore(
  options: { maxEntries?: number } = {},
): EndpointIdempotencyStore {
  const maxEntries = options.maxEntries ?? 100_000;
  assertPositiveInteger("memory endpoint idempotency store maxEntries", maxEntries);
  const records = new Map<string, EndpointIdempotencyRecord>();
  const live = (key: string, now: number): EndpointIdempotencyRecord | null => {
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
    claim: async (key, record, now): Promise<EndpointIdempotencyClaim> => {
      assertEndpointIdempotencyStoreArgs(key, record.id, record.fingerprint);
      const existing = live(key, now);
      if (existing !== null) {
        return { kind: "duplicate", record: copyRecord(existing) };
      }
      if (records.size >= maxEntries) {
        for (const [candidate, entry] of records) {
          if (entry.expiresAt <= now) {
            records.delete(candidate);
          }
        }
      }
      while (records.size >= maxEntries) {
        records.delete(String(records.keys().next().value));
      }
      records.set(key, {
        expiresAt: record.expiresAt,
        fingerprint: record.fingerprint,
        id: record.id,
        response: null,
      });
      return { kind: "claimed" };
    },
    complete: async (key, id, response, retainUntil, now): Promise<void> => {
      assertStoredEndpointResponse(response);
      const record = records.get(key);
      if (record === undefined || record.id !== id) {
        return;
      }
      if (retainUntil <= now) {
        records.delete(key);
      } else {
        records.set(key, { ...record, expiresAt: retainUntil, response: copyResponse(response) });
      }
    },
    peek: async (key, now): Promise<EndpointIdempotencyRecord | null> => {
      const record = live(key, now);
      return record === null ? null : copyRecord(record);
    },
    release: async (key, id): Promise<void> => {
      const record = records.get(key);
      if (record?.id === id) {
        records.delete(key);
      }
    },
  };
}

export function defineDeferredEndpointIdempotencyStore(
  init: (env: unknown) => EndpointIdempotencyStore,
  options: { scope: StoreScope },
): DeferredEndpointIdempotencyStore {
  const scope = declaredStoreScope(options, "defineDeferredEndpointIdempotencyStore");
  const deferred = defineDeferred((env) => {
    const resolved = init(env);
    assertResolvedStoreScope("defineDeferredEndpointIdempotencyStore", scope, resolved);
    return resolved;
  });
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store: {
      scope,
      claim: async (key, record, now): Promise<EndpointIdempotencyClaim> =>
        deferred.get().claim(key, record, now),
      complete: async (key, id, response, retainUntil, now): Promise<void> => {
        await deferred.get().complete(key, id, response, retainUntil, now);
      },
      peek: async (key, now): Promise<EndpointIdempotencyRecord | null> =>
        deferred.get().peek(key, now),
      release: async (key, id): Promise<void> => {
        await deferred.get().release(key, id);
      },
    },
  };
}

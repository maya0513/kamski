import { defineDeferred, type Deferred } from "./env.ts";
import { isRecord } from "./record.ts";

export interface StoredObject {
  readonly key: string;
  readonly size: number;
  readonly contentType: string;
  readonly etag: string;
  readonly metadata: Readonly<Record<string, string>>;
}

export interface StoredBody {
  readonly object: StoredObject;
  bytes(): Promise<Uint8Array>;
  stream(): ReadableStream<Uint8Array>;
}

export interface PutObjectOptions {
  contentType?: string | undefined;
  metadata?: Readonly<Record<string, string>> | undefined;
}

export interface ListObjectsOptions {
  prefix?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface ListObjectsResult {
  objects: StoredObject[];
  truncated: boolean;
  cursor?: string;
}

export type ObjectBodyInput = Uint8Array | ArrayBuffer | Blob | string;

export interface ObjectStore {
  put(key: string, body: ObjectBodyInput, options?: PutObjectOptions): Promise<StoredObject>;
  get(key: string): Promise<StoredBody | null>;
  head(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
  list(options?: ListObjectsOptions): Promise<ListObjectsResult>;
}

export function assertObjectKey(key: string): string {
  if (
    typeof key !== "string" ||
    key.length === 0 ||
    key.length > 1024 ||
    key.startsWith("/") ||
    key.includes("\\") ||
    key.includes("\0") ||
    key.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new TypeError(
      `object key must be a relative path without empty, "." or ".." segments: ${JSON.stringify(key)}`,
    );
  }
  return key;
}

export interface ResolvedListOptions {
  cursor: string;
  limit: number;
  prefix: string;
}

export function assertListOptions(options: ListObjectsOptions): ResolvedListOptions {
  const limit = options.limit ?? 1000;
  if (!Number.isInteger(limit) || limit <= 0 || limit > 1000) {
    throw new TypeError("list limit must be an integer from 1 to 1000");
  }
  return { cursor: options.cursor ?? "", limit, prefix: options.prefix ?? "" };
}

export function listPage(
  objects: readonly StoredObject[],
  options: ListObjectsOptions,
): ListObjectsResult {
  const { cursor, limit, prefix } = assertListOptions(options),
    matching = objects
      .filter((object) => object.key.startsWith(prefix) && object.key > cursor)
      .toSorted((a, b) => a.key.localeCompare(b.key)),
    page = matching.slice(0, limit),
    truncated = matching.length > limit,
    last = page.at(-1);
  return truncated && last !== undefined
    ? { cursor: last.key, objects: page, truncated }
    : { objects: page, truncated };
}

export async function bodyBytes(body: ObjectBodyInput): Promise<Uint8Array> {
  if (typeof body === "string") {
    return new TextEncoder().encode(body);
  }
  if (body instanceof Uint8Array) {
    return new Uint8Array(body);
  }
  if (body instanceof ArrayBuffer) {
    return new Uint8Array(new Uint8Array(body));
  }
  if (body instanceof Blob) {
    return new Uint8Array(await body.arrayBuffer());
  }
  throw new TypeError("object body must be a string, Uint8Array, ArrayBuffer, or Blob");
}

export async function etagOf(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function storedBody(object: StoredObject, bytes: Uint8Array): StoredBody {
  return {
    bytes: async (): Promise<Uint8Array> => new Uint8Array(bytes),
    object,
    stream: (): ReadableStream<Uint8Array> =>
      new ReadableStream<Uint8Array>({
        start(controller): void {
          controller.enqueue(new Uint8Array(bytes));
          controller.close();
        },
      }),
  };
}

export function putOptions(options: PutObjectOptions | undefined): {
  contentType: string;
  metadata: Record<string, string>;
} {
  const contentType = options?.contentType ?? "application/octet-stream",
    metadata = options?.metadata ?? {};
  if (typeof contentType !== "string" || contentType.length === 0) {
    throw new TypeError("object contentType must be a non-empty string");
  }
  if (!isRecord(metadata)) {
    throw new TypeError("object metadata must be an object");
  }
  for (const [name, value] of Object.entries(metadata)) {
    if (name.length === 0 || typeof value !== "string") {
      throw new TypeError("object metadata must map names to strings");
    }
  }
  return { contentType, metadata: { ...metadata } };
}

interface MemoryEntry {
  object: StoredObject;
  bytes: Uint8Array;
}

export function createMemoryObjectStore(options?: { maxEntries?: number }): ObjectStore {
  const maxEntries = options?.maxEntries ?? 100_000;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new TypeError("maxEntries must be a positive integer");
  }
  const entries = new Map<string, MemoryEntry>();
  return {
    delete: async (key): Promise<void> => {
      entries.delete(assertObjectKey(key));
    },
    get: async (key): Promise<StoredBody | null> => {
      const entry = entries.get(assertObjectKey(key));
      return entry === undefined ? null : storedBody(entry.object, entry.bytes);
    },
    head: async (key): Promise<StoredObject | null> =>
      entries.get(assertObjectKey(key))?.object ?? null,
    list: async (listOptions = {}): Promise<ListObjectsResult> =>
      listPage(
        [...entries.values()].map((entry) => entry.object),
        listOptions,
      ),
    put: async (key, body, putOpts): Promise<StoredObject> => {
      assertObjectKey(key);
      const bytes = await bodyBytes(body),
        { contentType, metadata } = putOptions(putOpts),
        object: StoredObject = Object.freeze({
          contentType,
          etag: await etagOf(bytes),
          key,
          metadata: Object.freeze(metadata),
          size: bytes.length,
        });
      if (!entries.has(key) && entries.size >= maxEntries) {
        entries.delete(String(entries.keys().next().value));
      }
      entries.set(key, { bytes, object });
      return object;
    },
  };
}

export interface R2ObjectLike {
  key: string;
  size: number;
  etag: string;
  httpMetadata?: { contentType?: string } | undefined;
  customMetadata?: Record<string, string> | undefined;
}

export interface R2ObjectBodyLike extends R2ObjectLike {
  body: ReadableStream<Uint8Array>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2ListResultLike {
  objects: R2ObjectLike[];
  truncated: boolean;
  cursor?: string;
}

export interface R2BucketLike {
  put(
    key: string,
    value: Uint8Array,
    options?: {
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<R2ObjectLike | null>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  head(key: string): Promise<R2ObjectLike | null>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<R2ListResultLike>;
}

function fromR2(object: R2ObjectLike): StoredObject {
  return Object.freeze({
    contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
    etag: object.etag,
    key: object.key,
    metadata: Object.freeze({ ...object.customMetadata }),
    size: object.size,
  });
}

export function createR2ObjectStore(bucket: R2BucketLike): ObjectStore {
  return {
    delete: async (key): Promise<void> => {
      await bucket.delete(assertObjectKey(key));
    },
    get: async (key): Promise<StoredBody | null> => {
      const found = await bucket.get(assertObjectKey(key));
      if (found === null) {
        return null;
      }
      const object = fromR2(found);
      return {
        bytes: async (): Promise<Uint8Array> => new Uint8Array(await found.arrayBuffer()),
        object,
        stream: (): ReadableStream<Uint8Array> => found.body,
      };
    },
    head: async (key): Promise<StoredObject | null> => {
      const found = await bucket.head(assertObjectKey(key));
      return found === null ? null : fromR2(found);
    },
    list: async (listOptions = {}): Promise<ListObjectsResult> => {
      const { cursor, limit, prefix } = assertListOptions(listOptions),
        result = await bucket.list({
          ...(cursor === "" ? {} : { cursor }),
          limit,
          ...(prefix === "" ? {} : { prefix }),
        }),
        objects = result.objects.map(fromR2);
      return result.truncated && result.cursor !== undefined
        ? { cursor: result.cursor, objects, truncated: true }
        : { objects, truncated: result.truncated };
    },
    put: async (key, body, putOpts): Promise<StoredObject> => {
      assertObjectKey(key);
      const bytes = await bodyBytes(body),
        { contentType, metadata } = putOptions(putOpts),
        stored = await bucket.put(key, bytes, {
          customMetadata: metadata,
          httpMetadata: { contentType },
        });
      if (stored === null) {
        throw new Error(`object store did not store ${JSON.stringify(key)}`);
      }
      return fromR2(stored);
    },
  };
}

export interface DeferredObjectStore {
  bind(env: unknown): void;
  store: ObjectStore;
}

export function defineDeferredObjectStore(
  init: (env: unknown) => ObjectStore,
): DeferredObjectStore {
  const deferred: Deferred<ObjectStore> = defineDeferred(init);
  const store: ObjectStore = {
    delete: async (key): Promise<void> => {
      await deferred.get().delete(key);
    },
    get: (key): Promise<StoredBody | null> => deferred.get().get(key),
    head: (key): Promise<StoredObject | null> => deferred.get().head(key),
    list: (options): Promise<ListObjectsResult> => deferred.get().list(options),
    put: (key, body, options): Promise<StoredObject> => deferred.get().put(key, body, options),
  };
  return {
    bind: (env: unknown): void => {
      if (env !== undefined) {
        deferred.bind(env);
      }
    },
    store,
  };
}

import { assertPositiveInteger, isRecord } from "@kamski-js/core/internal";
import type {
  ListObjectsOptions,
  ListObjectsResult,
  ObjectBodyInput,
  ObjectStore,
  PutObjectOptions,
  StoredBody,
  StoredObject,
} from "@kamski-js/core";

const encoder = new TextEncoder();

export function assertObjectKey(key: string): string {
  if (typeof key !== "string") {
    throw new TypeError(
      `object key must be a relative path without empty, "." or ".." segments: ${JSON.stringify(key)}`,
    );
  }
  if (
    key.length === 0 ||
    key.length > 1024 ||
    key.startsWith("/") ||
    key.includes("\\") ||
    key.includes("\0") ||
    key.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new Error(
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
  if (typeof limit !== "number") {
    throw new TypeError("object store list limit must be an integer from 1 to 1000");
  }
  if (!Number.isInteger(limit) || limit <= 0 || limit > 1000) {
    throw new Error("object store list limit must be an integer from 1 to 1000");
  }
  return { cursor: options.cursor ?? "", limit, prefix: options.prefix ?? "" };
}

export function compareObjectKeys(a: string, b: string): number {
  return Number(a > b) - Number(a < b);
}

function listPage(
  objects: readonly StoredObject[],
  options: ListObjectsOptions,
): ListObjectsResult {
  const { cursor, limit, prefix } = assertListOptions(options),
    matching = objects
      .filter((object) => object.key.startsWith(prefix) && object.key > cursor)
      .toSorted((a, b) => compareObjectKeys(a.key, b.key)),
    page = matching.slice(0, limit),
    truncated = matching.length > limit,
    last = page.at(-1);
  return truncated && last !== undefined
    ? { cursor: last.key, objects: page, truncated }
    : { objects: page, truncated };
}

async function bodyBytes(body: ObjectBodyInput): Promise<Uint8Array> {
  if (typeof body === "string") {
    return encoder.encode(body);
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

export function resolvePutOptions(options: PutObjectOptions | undefined): {
  contentType: string;
  metadata: Record<string, string>;
} {
  const contentType = options?.contentType ?? "application/octet-stream",
    metadata = options?.metadata ?? {};
  if (typeof contentType !== "string") {
    throw new TypeError("object contentType must be a non-empty string");
  }
  if (contentType.length === 0) {
    throw new Error("object contentType must be a non-empty string");
  }
  if (!isRecord(metadata)) {
    throw new TypeError("object metadata must be an object");
  }
  for (const [name, value] of Object.entries(metadata)) {
    if (typeof value !== "string") {
      throw new TypeError("object metadata must map names to strings");
    }
    if (name.length === 0) {
      throw new Error("object metadata must map names to strings");
    }
  }
  return { contentType, metadata: { ...metadata } };
}

export async function preparePut(
  key: string,
  body: Parameters<ObjectStore["put"]>[1],
  putOpts: PutObjectOptions | undefined,
): Promise<{ bytes: Uint8Array; contentType: string; metadata: Record<string, string> }> {
  assertObjectKey(key);
  const bytes = await bodyBytes(body),
    { contentType, metadata } = resolvePutOptions(putOpts);
  return { bytes, contentType, metadata };
}

export async function storedObjectFor(
  key: string,
  bytes: Uint8Array,
  options: { contentType: string; metadata: Record<string, string> },
): Promise<StoredObject> {
  const { contentType, metadata } = options;
  return Object.freeze({
    contentType,
    etag: await etagOf(bytes),
    key,
    metadata: Object.freeze(metadata),
    size: bytes.length,
  });
}

interface MemoryEntry {
  object: StoredObject;
  bytes: Uint8Array;
}

export function createMemoryObjectStore(options?: { maxEntries?: number }): ObjectStore {
  const maxEntries = options?.maxEntries ?? 100_000;
  assertPositiveInteger("memory object store maxEntries", maxEntries);
  const entries = new Map<string, MemoryEntry>();
  return {
    scope: "process",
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
      const { bytes, contentType, metadata } = await preparePut(key, body, putOpts),
        object = await storedObjectFor(key, bytes, { contentType, metadata });
      if (!entries.has(key) && entries.size >= maxEntries) {
        entries.delete(String(entries.keys().next().value));
      }
      entries.set(key, { bytes, object });
      return object;
    },
  };
}

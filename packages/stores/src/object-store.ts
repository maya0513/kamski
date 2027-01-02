import type {
  ListObjectsOptions,
  ListObjectsResult,
  ObjectBodyInput,
  ObjectStore,
  PutObjectOptions,
  StoredBody,
  StoredObject,
} from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";

export type {
  ListObjectsOptions,
  ListObjectsResult,
  ObjectBodyInput,
  ObjectStore,
  PutObjectOptions,
  StoredBody,
  StoredObject,
} from "@kamski-js/core";

export function assertObjectKey(key: string): string {
  const message = `object key must be a relative path without empty, "." or ".." segments: ${JSON.stringify(
    key,
  )}`;
  const candidate: unknown = key;
  if (typeof candidate !== "string") {
    throw new TypeError(message);
  }
  const segments = key.split("/");
  if (
    key.length === 0 ||
    key.length > 1024 ||
    key.includes("\\") ||
    key.split("").some((char) => char.charCodeAt(0) <= 31 || char.charCodeAt(0) === 127) ||
    segments.some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new Error(message);
  }
  return key;
}

export function compareObjectKeys(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

export function assertListOptions(options: ListObjectsOptions = {}): {
  cursor: string | undefined;
  limit: number;
  prefix: string;
} {
  const limit = options.limit ?? 1000;
  if (typeof limit !== "number") {
    throw new TypeError("object store list limit must be an integer from 1 to 1000");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new Error("object store list limit must be an integer from 1 to 1000");
  }
  return { cursor: options.cursor, limit, prefix: options.prefix ?? "" };
}

export function resolvePutOptions(options: PutObjectOptions = {}): {
  contentType: string;
  metadata: Record<string, string>;
} {
  const contentType = options.contentType ?? "application/octet-stream";
  if (typeof contentType !== "string") {
    throw new TypeError("object contentType must be a non-empty string");
  }
  if (contentType.length === 0) {
    throw new Error("object contentType must be a non-empty string");
  }
  const metadata = options.metadata ?? {};
  if (!isRecord(metadata)) {
    throw new TypeError("object metadata must be an object");
  }
  const copy: Record<string, string> = {};
  for (const [name, value] of Object.entries(metadata)) {
    if (name.length === 0 || typeof value !== "string") {
      throw new Error("object metadata must map names to strings");
    }
    Object.defineProperty(copy, name, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
  }
  return { contentType, metadata: copy };
}

export async function etagOf(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function objectBodyBytes(body: ObjectBodyInput): Promise<Uint8Array> {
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
  if (body instanceof ReadableStream) {
    return new Uint8Array(await new Response(body).arrayBuffer());
  }
  throw new TypeError(
    "object body must be a string, Uint8Array, ArrayBuffer, Blob, or ReadableStream",
  );
}

export function storedBodyOf(object: StoredObject, bytes: Uint8Array): StoredBody {
  const copy = new Uint8Array(bytes);
  return {
    bytes: async () => new Uint8Array(copy),
    object: { ...object, metadata: { ...object.metadata } },
    stream: () => new Response(new Uint8Array(copy)).body as ReadableStream<Uint8Array>,
    text: async () => new TextDecoder().decode(copy),
  };
}

export function paginateObjects(
  objects: StoredObject[],
  options: { cursor: string | undefined; limit: number; prefix: string },
): ListObjectsResult {
  const matching = objects
      .filter(
        (object) =>
          object.key.startsWith(options.prefix) &&
          (options.cursor === undefined || object.key > options.cursor),
      )
      .toSorted((a, b) => compareObjectKeys(a.key, b.key)),
    page = matching.slice(0, options.limit),
    truncated = matching.length > page.length;
  return {
    ...(truncated ? { cursor: page.at(-1)?.key as string } : {}),
    objects: page,
    truncated,
  };
}

interface MemoryObject {
  bytes: Uint8Array;
  object: StoredObject;
}

export function createMemoryObjectStore(options: { maxEntries?: number } = {}): ObjectStore {
  const maxEntries = options.maxEntries ?? 10_000;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error("memory object store maxEntries must be a positive integer");
  }
  const entries = new Map<string, MemoryObject>();
  return {
    delete: async (key): Promise<void> => {
      entries.delete(assertObjectKey(key));
    },
    get: async (key): Promise<StoredBody | null> => {
      const entry = entries.get(assertObjectKey(key));
      return entry === undefined ? null : storedBodyOf(entry.object, entry.bytes);
    },
    head: async (key): Promise<StoredObject | null> => {
      const entry = entries.get(assertObjectKey(key));
      return entry === undefined
        ? null
        : { ...entry.object, metadata: { ...entry.object.metadata } };
    },
    list: async (listOptions) =>
      paginateObjects(
        [...entries.values()].map((entry) => structuredClone(entry.object)),
        assertListOptions(listOptions),
      ),
    put: async (key, body, putOptions): Promise<StoredObject> => {
      const validKey = assertObjectKey(key),
        resolved = resolvePutOptions(putOptions),
        bytes = await objectBodyBytes(body),
        object: StoredObject = {
          contentType: resolved.contentType,
          etag: await etagOf(bytes),
          key: validKey,
          lastModified: new Date().toISOString(),
          metadata: resolved.metadata,
          size: bytes.length,
        };
      entries.delete(validKey);
      entries.set(validKey, { bytes, object });
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value as string;
        entries.delete(oldest);
      }
      return { ...object, metadata: { ...object.metadata } };
    },
    scope: "process",
  };
}

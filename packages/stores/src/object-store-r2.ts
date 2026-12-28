import type {
  ListObjectsResult,
  ObjectStore,
  R2BucketLike,
  R2ObjectLike,
  StoredBody,
  StoredObject,
} from "@kamski-js/core";
import {
  assertListOptions,
  assertObjectKey,
  objectBodyBytes,
  resolvePutOptions,
  storedBodyOf,
} from "./object-store.ts";

function storedObjectOf(object: R2ObjectLike): StoredObject {
  return {
    contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
    etag: object.etag,
    key: object.key,
    ...(object.uploaded === undefined ? {} : { lastModified: object.uploaded.toISOString() }),
    metadata: { ...object.customMetadata },
    size: object.size,
  };
}

export function createR2ObjectStore(bucket: R2BucketLike): ObjectStore {
  return {
    delete: async (key): Promise<void> => {
      await bucket.delete(assertObjectKey(key));
    },
    get: async (key): Promise<StoredBody | null> => {
      const body = await bucket.get(assertObjectKey(key));
      if (body === null) {
        return null;
      }
      return storedBodyOf(storedObjectOf(body), new Uint8Array(await body.arrayBuffer()));
    },
    head: async (key): Promise<StoredObject | null> => {
      const object = await bucket.head(assertObjectKey(key));
      return object === null ? null : storedObjectOf(object);
    },
    list: async (listOptions): Promise<ListObjectsResult> => {
      const resolved = assertListOptions(listOptions),
        result = await bucket.list({
          ...(resolved.cursor === undefined ? {} : { cursor: resolved.cursor }),
          limit: resolved.limit,
          ...(resolved.prefix === "" ? {} : { prefix: resolved.prefix }),
        });
      return {
        ...(result.truncated && result.cursor !== undefined ? { cursor: result.cursor } : {}),
        objects: result.objects.map(storedObjectOf),
        truncated: result.truncated,
      };
    },
    put: async (key, body, putOptions): Promise<StoredObject> => {
      const validKey = assertObjectKey(key),
        resolved = resolvePutOptions(putOptions),
        bytes = await objectBodyBytes(body),
        stored = await bucket.put(validKey, bytes, {
          customMetadata: resolved.metadata,
          httpMetadata: { contentType: resolved.contentType },
        });
      if (stored === null) {
        throw new Error(`r2 object store did not store ${JSON.stringify(validKey)}`);
      }
      return storedObjectOf(stored);
    },
    scope: "shared",
  };
}

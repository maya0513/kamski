import type {
  ListObjectsResult,
  ObjectStore,
  R2BucketLike,
  R2ObjectLike,
  StoredBody,
  StoredObject,
} from "@kamski-js/core";

import { assertListOptions, assertObjectKey, bodyBytes, putOptions } from "./object-store.ts";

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
        throw new Error(
          `object store did not store ${JSON.stringify(key)}: the R2 bucket returned no stored object, so check the bucket binding and retry`,
        );
      }
      return fromR2(stored);
    },
  };
}

import { defineDeferred, type Deferred } from "./env.ts";
import { assertResolvedStoreScope, declaredStoreScope, type StoreScope } from "./store-scope.ts";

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
  readonly scope: StoreScope;
  put(key: string, body: ObjectBodyInput, options?: PutObjectOptions): Promise<StoredObject>;
  get(key: string): Promise<StoredBody | null>;
  head(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
  list(options?: ListObjectsOptions): Promise<ListObjectsResult>;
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

export interface DeferredObjectStore {
  bind(env: unknown): void;
  store: ObjectStore;
}

export function defineDeferredObjectStore(
  init: (env: unknown) => ObjectStore,
  options: { scope: StoreScope },
): DeferredObjectStore {
  const scope = declaredStoreScope(options, "defineDeferredObjectStore");
  const deferred: Deferred<ObjectStore> = defineDeferred((env) => {
    const resolved = init(env);
    assertResolvedStoreScope("defineDeferredObjectStore", scope, resolved);
    return resolved;
  });
  const store: ObjectStore = {
    scope,
    delete: async (key): Promise<void> => {
      await deferred.get().delete(key);
    },
    get: (key): Promise<StoredBody | null> => deferred.get().get(key),
    head: (key): Promise<StoredObject | null> => deferred.get().head(key),
    list: (listOptions): Promise<ListObjectsResult> => deferred.get().list(listOptions),
    put: (key, body, putOptions): Promise<StoredObject> =>
      deferred.get().put(key, body, putOptions),
  };
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store,
  };
}

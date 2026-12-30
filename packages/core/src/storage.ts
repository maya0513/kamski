import { defineDeferred, type BindableDeferred } from "./env.ts";
import { assertResolvedStoreScope, declaredStoreScope, type StoreScope } from "./store-scope.ts";

export interface StoredObject {
  contentType: string;
  etag: string;
  key: string;
  lastModified?: string;
  metadata: Record<string, string>;
  size: number;
}

export interface StoredBody {
  bytes(): Promise<Uint8Array>;
  object: StoredObject;
  stream(): ReadableStream<Uint8Array>;
  text?(): Promise<string>;
}

export type ObjectBodyInput = string | Uint8Array | ArrayBuffer | Blob | ReadableStream<Uint8Array>;

export interface PutObjectOptions {
  contentType?: string;
  metadata?: Record<string, string>;
}

export interface ListObjectsOptions {
  cursor?: string | undefined;
  limit?: number;
  prefix?: string;
}

export interface ListObjectsResult {
  cursor?: string;
  objects: StoredObject[];
  truncated: boolean;
}

export interface ObjectStore {
  readonly scope: StoreScope;
  delete(key: string): Promise<void>;
  get(key: string): Promise<StoredBody | null>;
  head(key: string): Promise<StoredObject | null>;
  list(options?: ListObjectsOptions): Promise<ListObjectsResult>;
  put(key: string, body: ObjectBodyInput, options?: PutObjectOptions): Promise<StoredObject>;
}

export interface DeferredObjectStore<Env = unknown> extends BindableDeferred<Env> {
  readonly store: ObjectStore;
}

export function defineDeferredObjectStore<Env = unknown>(
  init: (env: Env | undefined) => ObjectStore,
  options: { scope: StoreScope },
): DeferredObjectStore<Env> {
  const scope = declaredStoreScope(options, "defineDeferredObjectStore");
  const deferred = defineDeferred<ObjectStore, Env>((env) => {
    const store = init(env);
    assertResolvedStoreScope("defineDeferredObjectStore", scope, store);
    return store;
  });
  const store: ObjectStore = {
    scope,
    delete: async (key) => deferred.get().delete(key),
    get: async (key) => deferred.get().get(key),
    head: async (key) => deferred.get().head(key),
    list: async (listOptions) => deferred.get().list(listOptions),
    put: async (key, body, putOptions) => deferred.get().put(key, body, putOptions),
  };
  return {
    bind(env: Env, bindOptions?: { production?: boolean }): void {
      deferred.bind(env, bindOptions);
    },
    store,
  };
}

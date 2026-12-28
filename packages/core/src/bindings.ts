import type { D1DatabaseLike } from "./d1.ts";

export type {
  D1AllResult,
  D1BatchResult,
  D1DatabaseLike,
  D1PreparedStatementLike,
  D1Value,
} from "./d1.ts";

export interface KvListResultLike {
  cursor?: string | undefined;
  keys: { expiration?: number; metadata?: unknown; name: string }[];
  list_complete: boolean;
}

export interface KvNamespaceLike {
  delete(key: string): Promise<void>;
  get(key: string): Promise<string | null>;
  get(key: string, type: "text" | "json" | "arrayBuffer" | "stream"): Promise<unknown>;
  list?(options?: {
    cursor?: string | undefined;
    limit?: number;
    prefix?: string;
  }): Promise<KvListResultLike>;
  put(
    key: string,
    value: string,
    options?: { expiration?: number; expirationTtl?: number; metadata?: unknown },
  ): Promise<void>;
}

export interface R2ObjectLike {
  customMetadata?: Record<string, string> | undefined;
  etag: string;
  httpEtag?: string | undefined;
  httpMetadata?: Record<string, string> | undefined;
  key: string;
  size: number;
  uploaded?: Date | undefined;
  version?: string | undefined;
}

export interface R2ObjectBodyLike extends R2ObjectLike {
  arrayBuffer(): Promise<ArrayBuffer>;
  body: ReadableStream;
  json?<T = unknown>(): Promise<T>;
  text?(): Promise<string>;
}

export interface R2ListResultLike {
  cursor?: string;
  delimitedPrefixes?: string[];
  objects: R2ObjectLike[];
  truncated: boolean;
}

export interface R2BucketLike {
  delete(key: string): Promise<void>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  head(key: string): Promise<R2ObjectLike | null>;
  list(options?: {
    cursor?: string;
    delimiter?: string;
    limit?: number;
    prefix?: string;
  }): Promise<R2ListResultLike>;
  put(
    key: string,
    value: Uint8Array,
    options?: {
      customMetadata?: Record<string, string>;
      httpMetadata?: Record<string, string>;
    },
  ): Promise<R2ObjectLike | null>;
}

export interface QueueBindingLike {
  send(body: unknown, options?: { delaySeconds?: number }): Promise<void>;
  sendBatch?(messages: Iterable<{ body: unknown; delaySeconds?: number }>): Promise<void>;
}

function bindingValue(env: unknown, name: string): object | undefined {
  if (typeof env !== "object" || env === null) {
    return undefined;
  }
  const value: unknown = Reflect.get(env, name);
  return typeof value === "object" && value !== null ? value : undefined;
}

function hasMethods(value: object | undefined, methods: readonly string[]): boolean {
  return (
    value !== undefined &&
    methods.every((method) => typeof Reflect.get(value, method) === "function")
  );
}

function isD1Database(value: object | undefined): value is D1DatabaseLike {
  return hasMethods(value, ["prepare", "batch"]);
}

function isKvNamespace(value: object | undefined): value is KvNamespaceLike {
  return hasMethods(value, ["get", "put", "delete"]);
}

function isR2Bucket(value: object | undefined): value is R2BucketLike {
  return hasMethods(value, ["get", "head", "put", "delete", "list"]);
}

function isQueueBinding(value: object | undefined): value is QueueBindingLike {
  return hasMethods(value, ["send"]);
}

function requireMethods<T extends object>(
  args: {
    configKey: string;
    env: unknown;
    kind: string;
    name: string;
  },
  guard: (value: object | undefined) => value is T,
): T {
  const value = bindingValue(args.env, args.name);
  if (!guard(value)) {
    throw new Error(
      `the ${args.name} ${args.kind} binding is missing from the worker env: declare cloudflare.${args.configKey} in kamski.config.ts`,
    );
  }
  return value;
}

export function d1Binding(env: unknown, name: string): D1DatabaseLike {
  return requireMethods({ configKey: "d1Bindings", env, kind: "d1", name }, isD1Database);
}

export function kvBinding(env: unknown, name: string): KvNamespaceLike {
  return requireMethods({ configKey: "kvBindings", env, kind: "kv", name }, isKvNamespace);
}

export function r2Binding(env: unknown, name: string): R2BucketLike {
  return requireMethods({ configKey: "r2Bindings", env, kind: "r2", name }, isR2Bucket);
}

export function queueBinding(env: unknown, name: string): QueueBindingLike {
  const value = bindingValue(env, name);
  if (!isQueueBinding(value)) {
    throw new Error(
      `the ${name} queue binding is missing from the worker env: declare the queue transport in defineJobs and cloudflare.queueBindings in kamski.config.ts`,
    );
  }
  return value;
}

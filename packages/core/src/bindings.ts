import type { D1DatabaseLike } from "./d1.ts";
import type { QueueBindingLike } from "./jobs-cloudflare.ts";
import type { R2BucketLike } from "./storage.ts";
import { isRecord } from "./record.ts";

export interface KvListResultLike {
  keys: { name: string; expiration?: number }[];
  list_complete: boolean;
  cursor?: string | undefined;
}

export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list?:
    | ((options?: {
        prefix?: string;
        limit?: number;
        cursor?: string | undefined;
      }) => Promise<KvListResultLike>)
    | undefined;
}

type BindingGuard<T> = (value: unknown) => value is T;

function binding<T>(
  env: unknown,
  name: string,
  spec: { kind: string; configKey: string; guard: BindingGuard<T> },
): T {
  const { configKey, guard, kind } = spec;
  const value = isRecord(env) ? env[name] : undefined;
  if (!guard(value)) {
    throw new Error(
      `the ${name} ${kind} binding is missing from the worker env: declare cloudflare.${configKey} in kamski.config.ts`,
    );
  }
  return value;
}

function isD1Database(value: unknown): value is D1DatabaseLike {
  return (
    isRecord(value) && typeof value.prepare === "function" && typeof value.batch === "function"
  );
}

function isKvNamespace(value: unknown): value is KvNamespaceLike {
  return (
    isRecord(value) &&
    typeof value.get === "function" &&
    typeof value.put === "function" &&
    typeof value.delete === "function"
  );
}

export function d1Binding(env: unknown, name: string): D1DatabaseLike {
  return binding(env, name, { configKey: "d1Bindings", guard: isD1Database, kind: "d1" });
}

export function kvBinding(env: unknown, name: string): KvNamespaceLike {
  return binding(env, name, { configKey: "kvBindings", guard: isKvNamespace, kind: "kv" });
}

function isR2Bucket(value: unknown): value is R2BucketLike {
  return (
    isRecord(value) &&
    typeof value.put === "function" &&
    typeof value.get === "function" &&
    typeof value.head === "function" &&
    typeof value.delete === "function" &&
    typeof value.list === "function"
  );
}

export function r2Binding(env: unknown, name: string): R2BucketLike {
  return binding(env, name, { configKey: "r2Bindings", guard: isR2Bucket, kind: "r2" });
}

function isQueueBinding(value: unknown): value is QueueBindingLike {
  return isRecord(value) && typeof value.send === "function";
}

export function queueBinding(env: unknown, name: string): QueueBindingLike {
  const value = isRecord(env) ? env[name] : undefined;
  if (!isQueueBinding(value)) {
    throw new Error(
      `the ${name} queue binding is missing from the worker env: declare it once in defineJobs({ queue: { workers: { transport: "cloudflare", binding: "${name}" } } }) and rebuild so the generated Cloudflare queue binding matches`,
    );
  }
  return value;
}

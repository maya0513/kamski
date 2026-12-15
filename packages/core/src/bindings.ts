import type { D1DatabaseLike } from "./d1.ts";
import type { QueueBindingLike } from "./jobs-cloudflare.ts";
import type { R2BucketLike } from "./storage.ts";
import { isRecord } from "./record.ts";

export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

function bindingValue(env: unknown, name: string): unknown {
  return isRecord(env) ? env[name] : undefined;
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
  const value = bindingValue(env, name);
  if (!isD1Database(value)) {
    throw new Error(
      `the ${name} d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts`,
    );
  }
  return value;
}

export function kvBinding(env: unknown, name: string): KvNamespaceLike {
  const value = bindingValue(env, name);
  if (!isKvNamespace(value)) {
    throw new Error(
      `the ${name} kv binding is missing from the worker env: declare cloudflare.kvBindings in kamski.config.ts`,
    );
  }
  return value;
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
  const value = bindingValue(env, name);
  if (!isR2Bucket(value)) {
    throw new Error(
      `the ${name} r2 binding is missing from the worker env: declare cloudflare.r2Bindings in kamski.config.ts`,
    );
  }
  return value;
}

function isQueueBinding(value: unknown): value is QueueBindingLike {
  return isRecord(value) && typeof value.send === "function";
}

export function queueBinding(env: unknown, name: string): QueueBindingLike {
  const value = bindingValue(env, name);
  if (!isQueueBinding(value)) {
    throw new Error(
      `the ${name} queue binding is missing from the worker env: declare cloudflare.queueBindings in kamski.config.ts`,
    );
  }
  return value;
}

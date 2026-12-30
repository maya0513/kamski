import { defineDeferred, type Deferred, type StoreScope } from "@kamski-js/core";
import { assertResolvedStoreScope, declaredStoreScope } from "@kamski-js/core/internal";
import {
  assertRateLimitKey,
  assertRateLimitOptions,
  assertRateLimitRecordOptions,
  consumeRateLimitWindow,
  peekRateLimitWindow,
  recordRateLimitWindow,
  type RateLimitDecision,
  type RateLimitWindowOptions,
} from "./rate-limit-window.ts";

export type { RateLimitDecision, RateLimitWindowOptions } from "./rate-limit-window.ts";

export interface RateLimitStore {
  readonly scope: StoreScope;
  consume(key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision>;
  peek(key: string, options: RateLimitWindowOptions): Promise<RateLimitDecision>;
  record(key: string, options: { now: number; windowMs: number }): Promise<void>;
  reset(key: string): Promise<void>;
}

export function createMemoryRateLimitStore(options: { maxEntries?: number } = {}): RateLimitStore {
  const maxEntries = options.maxEntries ?? 10_000;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error("memory rate limit store maxEntries must be a positive integer");
  }
  const windows = new Map<string, number[]>();
  const makeRoom = (key: string, now: number): void => {
    if (windows.has(key) || windows.size < maxEntries) {
      return;
    }
    for (const [entryKey, expiries] of windows) {
      const pruned = expiries.filter((expiresAt) => expiresAt > now);
      if (pruned.length === 0) {
        windows.delete(entryKey);
      } else {
        windows.set(entryKey, pruned);
      }
    }
    while (windows.size >= maxEntries) {
      windows.delete(windows.keys().next().value as string);
    }
  };
  return {
    consume: async (key, consumeOptions): Promise<RateLimitDecision> => {
      assertRateLimitKey(key);
      assertRateLimitOptions(consumeOptions);
      const result = consumeRateLimitWindow(windows.get(key) ?? [], consumeOptions);
      makeRoom(key, consumeOptions.now);
      windows.set(key, result.state);
      return result.decision;
    },
    peek: async (key, peekOptions): Promise<RateLimitDecision> => {
      assertRateLimitKey(key);
      assertRateLimitOptions(peekOptions);
      const result = peekRateLimitWindow(windows.get(key) ?? [], peekOptions);
      if (result.state.length === 0) {
        windows.delete(key);
      } else {
        windows.set(key, result.state);
      }
      return result.decision;
    },
    record: async (key, recordOptions): Promise<void> => {
      assertRateLimitKey(key);
      assertRateLimitRecordOptions(recordOptions);
      makeRoom(key, recordOptions.now);
      windows.set(key, recordRateLimitWindow(windows.get(key) ?? [], recordOptions));
    },
    reset: async (key): Promise<void> => {
      assertRateLimitKey(key);
      windows.delete(key);
    },
    scope: "process",
  };
}

export interface DeferredRateLimitStore {
  bind(env: unknown, options?: { production?: boolean }): void;
  store: RateLimitStore;
}

export function defineDeferredRateLimitStore(
  init: (env: unknown) => RateLimitStore,
  options: { scope: StoreScope },
): DeferredRateLimitStore {
  const scope = declaredStoreScope(options, "defineDeferredRateLimitStore");
  const deferred: Deferred<RateLimitStore> = defineDeferred((env) => {
    const resolved = init(env);
    assertResolvedStoreScope("defineDeferredRateLimitStore", scope, resolved);
    return resolved;
  });
  return {
    bind: (env, bindOptions): void => {
      deferred.bind(env, bindOptions);
    },
    store: {
      consume: async (key, consumeOptions) => deferred.get().consume(key, consumeOptions),
      peek: async (key, peekOptions) => deferred.get().peek(key, peekOptions),
      record: async (key, recordOptions) => deferred.get().record(key, recordOptions),
      reset: async (key) => deferred.get().reset(key),
      scope,
    },
  };
}

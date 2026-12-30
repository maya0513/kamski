import { d1Binding } from "@kamski-js/backend";
import { defineDeferredRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { createD1RateLimitStore } from "@kamski-js/stores/d1";

const deferred = defineDeferredRateLimitStore(
  (env) => createD1RateLimitStore(d1Binding(env, "DB")),
  { scope: "shared" },
);

export function createRateLimitStore(): RateLimitStore {
  return deferred.store;
}

export function bindRateLimitEnv(env: unknown, options?: { production?: boolean }): void {
  deferred.bind(env, options);
}

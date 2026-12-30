import {
  d1Binding,
  defineDeferredEndpointIdempotencyStore,
  type EndpointIdempotencyStore,
} from "@kamski-js/backend";
import { createD1EndpointIdempotencyStore } from "@kamski-js/stores/d1";

const deferred = defineDeferredEndpointIdempotencyStore(
  (env) => createD1EndpointIdempotencyStore(d1Binding(env, "DB")),
  { scope: "shared" },
);

export function createIdempotencyStore(): EndpointIdempotencyStore {
  return deferred.store;
}

export function bindIdempotencyEnv(env: unknown, options?: { production?: boolean }): void {
  deferred.bind(env, options);
}

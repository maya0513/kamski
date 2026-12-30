import { d1Binding, defineDeferredJobDedupeStore, type JobDedupeStore } from "@kamski-js/backend";
import { createD1JobDedupeStore } from "@kamski-js/stores/d1";

const deferred = defineDeferredJobDedupeStore(
  (env) => createD1JobDedupeStore(d1Binding(env, "DB")),
  { scope: "shared" },
);

export const dedupeStore: JobDedupeStore = deferred.store;

export function bindDedupeEnv(env: unknown, options?: { production?: boolean }): void {
  deferred.bind(env, options);
}

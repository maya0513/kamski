import { defineDeferredJobDedupeStore, type JobDedupeStore } from "@kamski-js/backend";
import { createSqliteJobDedupeStore } from "@kamski-js/stores/sqlite";
import { resolveDatabasePath } from "./database.ts";

const deferred = defineDeferredJobDedupeStore(
  (env) =>
    createSqliteJobDedupeStore({
      path: resolveDatabasePath(env as Record<string, string | undefined>),
    }),
  { scope: "host" },
);

export const dedupeStore: JobDedupeStore = deferred.store;

export function bindDedupeEnv(env: unknown, options?: { production?: boolean }): void {
  deferred.bind(env, options);
}

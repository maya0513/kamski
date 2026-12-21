import type { JobDedupeStore } from "@kamski-js/backend";
import { createSqliteJobDedupeStore } from "@kamski-js/stores/sqlite";
import { resolveDatabasePath } from "./database.ts";

export const dedupeStore: JobDedupeStore = createSqliteJobDedupeStore({
  path: resolveDatabasePath(process.env),
});

export function bindDedupeEnv(_env: unknown): void {}

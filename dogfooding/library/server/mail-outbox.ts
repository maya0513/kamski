import type { MailOutboxStore } from "@kamski-js/stores";
import { createSqliteMailOutboxStore } from "@kamski-js/stores/sqlite";
import { resolveDatabasePath } from "./database.ts";

export function createMailOutbox(): MailOutboxStore {
  return createSqliteMailOutboxStore({ path: resolveDatabasePath(process.env) });
}

export function bindMailOutboxEnv(_env: unknown): void {}

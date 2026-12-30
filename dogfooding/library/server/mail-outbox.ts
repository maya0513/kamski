import type { MailOutboxStore } from "@kamski-js/stores";
import { createSqliteMailOutboxStore } from "@kamski-js/stores/sqlite";
import { resolveDatabasePath } from "./database.ts";

export function createMailOutbox(env: unknown = {}): MailOutboxStore {
  return createSqliteMailOutboxStore({ path: resolveDatabasePath(env as Record<string, string | undefined>) });
}

export function bindMailOutboxEnv(_env: unknown, _options?: { production?: boolean }): void {}

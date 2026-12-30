import { type EndpointIdempotencyStore } from "@kamski-js/backend";
import { createSqliteEndpointIdempotencyStore } from "@kamski-js/stores/sqlite";
import { resolveDatabasePath } from "./shop-db-node.ts";

export function createIdempotencyStore(
  env: unknown = {},
): EndpointIdempotencyStore {
  return createSqliteEndpointIdempotencyStore({ path: resolveDatabasePath(env as Record<string, string | undefined>) });
}

export function bindIdempotencyEnv(_env: unknown, _options?: { production?: boolean }): void {}

import { type EndpointIdempotencyStore } from "@kamski-js/backend";
import { createSqliteEndpointIdempotencyStore } from "@kamski-js/stores/sqlite";
import { resolveDatabasePath } from "./shop-db-node.ts";

export function createIdempotencyStore(): EndpointIdempotencyStore {
  return createSqliteEndpointIdempotencyStore({ path: resolveDatabasePath(process.env) });
}

export function bindIdempotencyEnv(_env: unknown): void {}

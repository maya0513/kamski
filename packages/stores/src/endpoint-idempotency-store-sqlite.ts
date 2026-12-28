import type {
  EndpointIdempotencyClaim,
  EndpointIdempotencyRecord,
  EndpointIdempotencyStore,
} from "@kamski-js/core";
import {
  assertEndpointIdempotencyStoreArgs,
  assertStoredEndpointResponse,
} from "@kamski-js/core/internal";
import {
  assertMaxEntries,
  decodeEndpointRecord,
  ENDPOINT_IDEMPOTENCY_MIGRATIONS,
} from "./endpoint-idempotency-store.ts";
import { createExpiryTracker } from "./expiry-tracker.ts";
import type { SqliteDriver } from "./sqlite-driver.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";

export type SqliteEndpointIdempotencyStore = EndpointIdempotencyStore & {
  close(): void;
};

export function createSqliteEndpointIdempotencyStore(options: {
  maxEntries?: number;
  path: string;
}): SqliteEndpointIdempotencyStore {
  const maxEntries = assertMaxEntries(
      "sqlite endpoint idempotency store",
      options.maxEntries ?? 10_000,
    ),
    driver: SqliteDriver = openMigratedSqliteDriver(
      options.path,
      "endpoint_idempotency",
      ENDPOINT_IDEMPOTENCY_MIGRATIONS,
    ),
    tracker = createExpiryTracker();
  tracker.reset(
    driver.prepare("SELECT MIN(expires_at) AS earliest FROM endpoint_idempotency_keys").get()
      ?.earliest,
  );
  const rowOf = (key: string): Record<string, unknown> | undefined =>
    driver.prepare("SELECT * FROM endpoint_idempotency_keys WHERE key = ?").get(key);
  return {
    claim: async (key, record, now): Promise<EndpointIdempotencyClaim> => {
      assertEndpointIdempotencyStoreArgs(key, record.id, record.fingerprint);
      let outcome: EndpointIdempotencyClaim | undefined;
      driver.transact(() => {
        const existing = rowOf(key);
        if (existing !== undefined && (existing.expires_at as number) > now) {
          outcome = { kind: "duplicate", record: decodeEndpointRecord(existing) };
          return;
        }
        if (tracker.isDue(now)) {
          driver.prepare("DELETE FROM endpoint_idempotency_keys WHERE expires_at <= ?").run(now);
        }
        const count = driver
          .prepare("SELECT COUNT(*) AS count FROM endpoint_idempotency_keys")
          .get()?.count as number;
        if (existing === undefined && count >= maxEntries) {
          driver
            .prepare(
              "DELETE FROM endpoint_idempotency_keys WHERE key IN (SELECT key FROM endpoint_idempotency_keys ORDER BY expires_at ASC LIMIT ?)",
            )
            .run(count - maxEntries + 1);
        }
        driver
          .prepare(
            "INSERT INTO endpoint_idempotency_keys (key, claim_id, fingerprint, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET claim_id = excluded.claim_id, fingerprint = excluded.fingerprint, expires_at = excluded.expires_at, response_status = NULL, response_headers = NULL, response_body = NULL",
          )
          .run(key, record.id, record.fingerprint, record.expiresAt);
        if (tracker.isDue(now)) {
          tracker.reset(
            driver
              .prepare("SELECT MIN(expires_at) AS earliest FROM endpoint_idempotency_keys")
              .get()?.earliest,
          );
        }
        tracker.observe(record.expiresAt);
        outcome = { kind: "claimed" };
      });
      return outcome as EndpointIdempotencyClaim;
    },
    close: (): void => {
      driver.close();
    },
    complete: async (key, id, response, retainUntil, now): Promise<void> => {
      assertEndpointIdempotencyStoreArgs(key, id, "fingerprint");
      assertStoredEndpointResponse(response);
      if (retainUntil <= now) {
        driver
          .prepare("DELETE FROM endpoint_idempotency_keys WHERE key = ? AND claim_id = ?")
          .run(key, id);
        return;
      }
      driver
        .prepare(
          "UPDATE endpoint_idempotency_keys SET response_status = ?, response_headers = ?, response_body = ?, expires_at = ? WHERE key = ? AND claim_id = ?",
        )
        .run(
          response.status,
          JSON.stringify(response.headers),
          response.body,
          retainUntil,
          key,
          id,
        );
      tracker.observe(retainUntil);
    },
    peek: async (key, now): Promise<EndpointIdempotencyRecord | null> => {
      assertEndpointIdempotencyStoreArgs(key, "id", "fingerprint");
      const row = rowOf(key);
      if (row === undefined) {
        return null;
      }
      if ((row.expires_at as number) <= now) {
        driver.prepare("DELETE FROM endpoint_idempotency_keys WHERE key = ?").run(key);
        return null;
      }
      return decodeEndpointRecord(row);
    },
    release: async (key, id): Promise<void> => {
      assertEndpointIdempotencyStoreArgs(key, id, "fingerprint");
      driver
        .prepare("DELETE FROM endpoint_idempotency_keys WHERE key = ? AND claim_id = ?")
        .run(key, id);
    },
    scope: driver.scope,
  };
}

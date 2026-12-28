import type {
  D1DatabaseLike,
  EndpointIdempotencyClaim,
  EndpointIdempotencyRecord,
  EndpointIdempotencyStore,
} from "@kamski-js/core";
import {
  assertEndpointIdempotencyStoreArgs,
  assertStoredEndpointResponse,
} from "@kamski-js/core/internal";
import { createD1SchemaGate } from "./d1-migration.ts";
import {
  assertMaxEntries,
  decodeEndpointRecord,
  ENDPOINT_IDEMPOTENCY_MIGRATIONS,
} from "./endpoint-idempotency-store.ts";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";

export function createD1EndpointIdempotencyStore(
  db: D1DatabaseLike,
  options: { maxEntries?: number } = {},
): EndpointIdempotencyStore {
  const maxEntries = assertMaxEntries(
      "d1 endpoint idempotency store",
      options.maxEntries ?? 10_000,
    ),
    tracker = createExpiryTracker(),
    ensure = createD1SchemaGate(db, "endpoint_idempotency", {
      afterMigrate: async () => {
        const row = await db
          .prepare("SELECT MIN(expires_at) AS earliest FROM endpoint_idempotency_keys")
          .first<{ earliest: unknown }>();
        tracker.reset(row?.earliest);
      },
      migrations: ENDPOINT_IDEMPOTENCY_MIGRATIONS,
    });
  const rowOf = async (key: string): Promise<Record<string, unknown> | null> =>
    db.prepare("SELECT * FROM endpoint_idempotency_keys WHERE key = ?").bind(key).first();
  return {
    claim: async (key, record, now): Promise<EndpointIdempotencyClaim> => {
      assertEndpointIdempotencyStoreArgs(key, record.id, record.fingerprint);
      await ensure();
      const due = tracker.isDue(now),
        statements = [];
      if (due) {
        statements.push(
          db.prepare("DELETE FROM endpoint_idempotency_keys WHERE expires_at <= ?").bind(now),
        );
      }
      statements.push(
        db
          .prepare(
            "DELETE FROM endpoint_idempotency_keys WHERE NOT EXISTS (SELECT 1 FROM endpoint_idempotency_keys WHERE key = ? AND expires_at > ?) AND key IN (SELECT key FROM endpoint_idempotency_keys WHERE expires_at > ? ORDER BY expires_at ASC LIMIT MAX(0, (SELECT COUNT(*) FROM endpoint_idempotency_keys WHERE expires_at > ?) - ? + 1))",
          )
          .bind(key, now, now, now, maxEntries),
        db
          .prepare(
            "INSERT INTO endpoint_idempotency_keys (key, claim_id, fingerprint, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET claim_id = excluded.claim_id, fingerprint = excluded.fingerprint, expires_at = excluded.expires_at, response_status = NULL, response_headers = NULL, response_body = NULL WHERE endpoint_idempotency_keys.expires_at <= ? RETURNING claim_id",
          )
          .bind(key, record.id, record.fingerprint, record.expiresAt, now),
        db.prepare("SELECT * FROM endpoint_idempotency_keys WHERE key = ?").bind(key),
      );
      if (due) {
        statements.push(
          db.prepare("SELECT MIN(expires_at) AS earliest FROM endpoint_idempotency_keys"),
        );
      }
      const results = await db.batch(statements),
        claimIndex = due ? 2 : 1,
        claimed = (results[claimIndex] as { results: unknown[] }).results.length > 0;
      if (due) {
        tracker.reset(earliestFromD1Batch(results));
      }
      if (!claimed) {
        const winner = (
          results[claimIndex + 1] as {
            results: Record<string, unknown>[];
          }
        ).results[0] as Record<string, unknown>;
        return { kind: "duplicate" as const, record: decodeEndpointRecord(winner) };
      }
      tracker.observe(record.expiresAt);
      return { kind: "claimed" as const };
    },
    complete: async (key, id, response, retainUntil, now): Promise<void> => {
      assertEndpointIdempotencyStoreArgs(key, id, "fingerprint");
      assertStoredEndpointResponse(response);
      await ensure();
      if (retainUntil <= now) {
        await db
          .prepare("DELETE FROM endpoint_idempotency_keys WHERE key = ? AND claim_id = ?")
          .bind(key, id)
          .run();
        return;
      }
      await db
        .prepare(
          "UPDATE endpoint_idempotency_keys SET response_status = ?, response_headers = ?, response_body = ?, expires_at = ? WHERE key = ? AND claim_id = ?",
        )
        .bind(
          response.status,
          JSON.stringify(response.headers),
          response.body,
          retainUntil,
          key,
          id,
        )
        .run();
      tracker.observe(retainUntil);
    },
    peek: async (key, now): Promise<EndpointIdempotencyRecord | null> => {
      assertEndpointIdempotencyStoreArgs(key, "id", "fingerprint");
      await ensure();
      const row = await rowOf(key);
      if (row === null) {
        return null;
      }
      if ((row.expires_at as number) <= now) {
        await db.prepare("DELETE FROM endpoint_idempotency_keys WHERE key = ?").bind(key).run();
        return null;
      }
      return decodeEndpointRecord(row);
    },
    release: async (key, id): Promise<void> => {
      assertEndpointIdempotencyStoreArgs(key, id, "fingerprint");
      await ensure();
      await db
        .prepare("DELETE FROM endpoint_idempotency_keys WHERE key = ? AND claim_id = ?")
        .bind(key, id)
        .run();
    },
    scope: "shared",
  };
}

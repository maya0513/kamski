import type {
  D1DatabaseLike,
  EndpointIdempotencyClaim,
  EndpointIdempotencyRecord,
  EndpointIdempotencyStore,
} from "@kamski-js/core";
import {
  assertEndpointIdempotencyStoreArgs,
  assertPositiveInteger,
  assertStoredEndpointResponse,
} from "@kamski-js/core/internal";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";
import { createD1SchemaGate } from "./d1-migration.ts";
import {
  ENDPOINT_IDEMPOTENCY_CLAIM_SQL,
  ENDPOINT_IDEMPOTENCY_COMPLETE_SQL,
  ENDPOINT_IDEMPOTENCY_EARLIEST_SQL,
  ENDPOINT_IDEMPOTENCY_EVICT_SQL,
  ENDPOINT_IDEMPOTENCY_MIGRATIONS,
  ENDPOINT_IDEMPOTENCY_RELEASE_SQL,
  ENDPOINT_IDEMPOTENCY_SELECT_SQL,
  ENDPOINT_IDEMPOTENCY_SWEEP_SQL,
  endpointIdempotencyRecordOf,
  type EndpointIdempotencyRow,
} from "./endpoint-idempotency-store.ts";

export interface D1EndpointIdempotencyStoreOptions {
  maxEntries?: number;
}

export function createD1EndpointIdempotencyStore(
  db: D1DatabaseLike,
  options: D1EndpointIdempotencyStoreOptions = {},
): EndpointIdempotencyStore {
  const maxEntries = options.maxEntries ?? 100_000;
  assertPositiveInteger("D1 endpoint idempotency store maxEntries", maxEntries);
  const tracker = createExpiryTracker();
  const ensureSchema = createD1SchemaGate({
    db,
    earliestSql: ENDPOINT_IDEMPOTENCY_EARLIEST_SQL,
    migrations: ENDPOINT_IDEMPOTENCY_MIGRATIONS,
    name: "endpoint_idempotency_keys",
    tracker,
  });
  return {
    scope: "shared",
    claim: async (key, record, now): Promise<EndpointIdempotencyClaim> => {
      assertEndpointIdempotencyStoreArgs(key, record.id, record.fingerprint);
      await ensureSchema();
      const evict = db.prepare(ENDPOINT_IDEMPOTENCY_EVICT_SQL).bind(key, maxEntries, key),
        claim = db
          .prepare(ENDPOINT_IDEMPOTENCY_CLAIM_SQL)
          .bind(key, record.id, record.fingerprint, record.expiresAt, now);
      let claimed: Record<string, unknown>[];
      if (tracker.isDue(now)) {
        const results = await db.batch([
          db.prepare(ENDPOINT_IDEMPOTENCY_SWEEP_SQL).bind(now),
          evict,
          claim,
          db.prepare(ENDPOINT_IDEMPOTENCY_EARLIEST_SQL),
        ]);
        tracker.reset(earliestFromD1Batch(results));
        claimed = (results[2] as { results: Record<string, unknown>[] }).results;
      } else {
        const results = await db.batch([evict, claim]);
        tracker.observe(record.expiresAt);
        claimed = (results[1] as { results: Record<string, unknown>[] }).results;
      }
      if (claimed.length > 0) {
        return { kind: "claimed" };
      }
      const row = await db
        .prepare(ENDPOINT_IDEMPOTENCY_SELECT_SQL)
        .bind(key, now)
        .first<EndpointIdempotencyRow>();
      return {
        kind: "duplicate",
        record: endpointIdempotencyRecordOf(row as EndpointIdempotencyRow),
      };
    },
    complete: async (key, id, response, retainUntil, now): Promise<void> => {
      assertStoredEndpointResponse(response);
      await ensureSchema();
      if (retainUntil <= now) {
        await db.prepare(ENDPOINT_IDEMPOTENCY_RELEASE_SQL).bind(key, id).run();
      } else {
        await db
          .prepare(ENDPOINT_IDEMPOTENCY_COMPLETE_SQL)
          .bind(
            retainUntil,
            response.status,
            JSON.stringify(response.headers),
            response.body,
            key,
            id,
          )
          .run();
        tracker.observe(retainUntil);
      }
    },
    peek: async (key, now): Promise<EndpointIdempotencyRecord | null> => {
      await ensureSchema();
      const row = await db
        .prepare(ENDPOINT_IDEMPOTENCY_SELECT_SQL)
        .bind(key, now)
        .first<EndpointIdempotencyRow>();
      return row === null ? null : endpointIdempotencyRecordOf(row);
    },
    release: async (key, id): Promise<void> => {
      await ensureSchema();
      await db.prepare(ENDPOINT_IDEMPOTENCY_RELEASE_SQL).bind(key, id).run();
    },
  };
}

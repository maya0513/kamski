import type {
  EndpointIdempotencyClaim,
  EndpointIdempotencyRecord,
  EndpointIdempotencyStore,
} from "@kamski-js/core";
import {
  assertEndpointIdempotencyStoreArgs,
  assertPositiveInteger,
  assertStoredEndpointResponse,
} from "@kamski-js/core/internal";
import { createExpiryTracker } from "./expiry-tracker.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";
import { sqliteStoreScope } from "./sqlite-scope.ts";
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

export interface SqliteEndpointIdempotencyStore extends EndpointIdempotencyStore {
  close(): void;
}

export interface SqliteEndpointIdempotencyStoreOptions {
  maxEntries?: number;
  path: string;
}

export function createSqliteEndpointIdempotencyStore(
  options: SqliteEndpointIdempotencyStoreOptions,
): SqliteEndpointIdempotencyStore {
  const maxEntries = options.maxEntries ?? 100_000;
  assertPositiveInteger("sqlite endpoint idempotency store maxEntries", maxEntries);
  const driver = openMigratedSqliteDriver(
    options.path,
    "endpoint_idempotency_keys",
    ENDPOINT_IDEMPOTENCY_MIGRATIONS,
  );
  const claimStatement = driver.prepare(ENDPOINT_IDEMPOTENCY_CLAIM_SQL),
    selectStatement = driver.prepare(ENDPOINT_IDEMPOTENCY_SELECT_SQL),
    completeStatement = driver.prepare(ENDPOINT_IDEMPOTENCY_COMPLETE_SQL),
    releaseStatement = driver.prepare(ENDPOINT_IDEMPOTENCY_RELEASE_SQL),
    sweepStatement = driver.prepare(ENDPOINT_IDEMPOTENCY_SWEEP_SQL),
    evictStatement = driver.prepare(ENDPOINT_IDEMPOTENCY_EVICT_SQL),
    earliestStatement = driver.prepare(ENDPOINT_IDEMPOTENCY_EARLIEST_SQL),
    tracker = createExpiryTracker();
  tracker.reset(earliestStatement.get()?.earliest);
  return {
    scope: sqliteStoreScope(options.path),
    claim: async (key, record, now): Promise<EndpointIdempotencyClaim> => {
      assertEndpointIdempotencyStoreArgs(key, record.id, record.fingerprint);
      let claimed: Record<string, unknown> | undefined;
      let nextEarliest: unknown = null;
      const due = tracker.isDue(now);
      driver.transact(() => {
        if (due) {
          sweepStatement.run(now);
        }
        evictStatement.run(key, maxEntries, key);
        claimed = claimStatement.get(key, record.id, record.fingerprint, record.expiresAt, now);
        if (due) {
          nextEarliest = earliestStatement.get()?.earliest;
        }
      });
      if (due) {
        tracker.reset(nextEarliest);
      } else {
        tracker.observe(record.expiresAt);
      }
      if (claimed !== undefined) {
        return { kind: "claimed" };
      }
      const row = selectStatement.get(key, now);
      return {
        kind: "duplicate",
        record: endpointIdempotencyRecordOf(row as unknown as EndpointIdempotencyRow),
      };
    },
    close: (): void => {
      driver.close();
    },
    complete: async (key, id, response, retainUntil, now): Promise<void> => {
      assertStoredEndpointResponse(response);
      if (retainUntil <= now) {
        releaseStatement.run(key, id);
      } else {
        completeStatement.run(
          retainUntil,
          response.status,
          JSON.stringify(response.headers),
          response.body,
          key,
          id,
        );
        tracker.observe(retainUntil);
      }
    },
    peek: async (key, now): Promise<EndpointIdempotencyRecord | null> => {
      const row = selectStatement.get(key, now);
      return row === undefined
        ? null
        : endpointIdempotencyRecordOf(row as unknown as EndpointIdempotencyRow);
    },
    release: async (key, id): Promise<void> => {
      releaseStatement.run(key, id);
    },
  };
}

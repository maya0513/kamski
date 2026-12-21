import type { JobDedupeClaim, JobDedupeRecord, JobDedupeStore } from "@kamski-js/core";
import { assertDedupeStoreArgs } from "@kamski-js/core/internal";
import { createExpiryTracker } from "./expiry-tracker.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";

const CLAIM_SQL =
  "INSERT INTO job_dedupe_keys (key, job_id, fingerprint, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET job_id = excluded.job_id, fingerprint = excluded.fingerprint, expires_at = excluded.expires_at WHERE job_dedupe_keys.expires_at <= ? RETURNING job_id";
const SELECT_SQL =
  "SELECT job_id, fingerprint, expires_at FROM job_dedupe_keys WHERE key = ? AND expires_at > ?";
const COMPLETE_SQL = "UPDATE job_dedupe_keys SET expires_at = ? WHERE key = ? AND job_id = ?";
const RELEASE_SQL = "DELETE FROM job_dedupe_keys WHERE key = ? AND job_id = ?";
const SWEEP_SQL = "DELETE FROM job_dedupe_keys WHERE expires_at <= ?";
const EARLIEST_SQL = "SELECT MIN(expires_at) AS earliest FROM job_dedupe_keys";
const MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS job_dedupe_keys (key TEXT PRIMARY KEY, job_id TEXT NOT NULL, fingerprint TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  ],
  ["CREATE INDEX IF NOT EXISTS job_dedupe_keys_expires_at ON job_dedupe_keys (expires_at)"],
];

export interface SqliteJobDedupeStore extends JobDedupeStore {
  close(): void;
}

export interface SqliteJobDedupeStoreOptions {
  path: string;
}

function recordOf(row: Record<string, unknown>): JobDedupeRecord {
  return {
    expiresAt: row.expires_at as number,
    fingerprint: row.fingerprint as string,
    id: row.job_id as string,
  };
}

export function createSqliteJobDedupeStore(
  options: SqliteJobDedupeStoreOptions,
): SqliteJobDedupeStore {
  const driver = openMigratedSqliteDriver(options.path, "job_dedupe_keys", MIGRATIONS);
  const claimStatement = driver.prepare(CLAIM_SQL),
    selectStatement = driver.prepare(SELECT_SQL),
    completeStatement = driver.prepare(COMPLETE_SQL),
    releaseStatement = driver.prepare(RELEASE_SQL),
    sweepStatement = driver.prepare(SWEEP_SQL),
    earliestStatement = driver.prepare(EARLIEST_SQL),
    tracker = createExpiryTracker();
  tracker.reset(earliestStatement.get()?.earliest);
  return {
    claim: async (key, record, now): Promise<JobDedupeClaim> => {
      assertDedupeStoreArgs(key, record.id, record.fingerprint);
      let claimed: Record<string, unknown> | undefined;
      let nextEarliest: unknown = null;
      const due = tracker.isDue(now);
      driver.transact(() => {
        if (due) {
          sweepStatement.run(now);
        }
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
      return { kind: "duplicate", record: recordOf(row as Record<string, unknown>) };
    },
    close: (): void => {
      driver.close();
    },
    complete: async (key, id, retainUntil, now): Promise<void> => {
      if (retainUntil <= now) {
        releaseStatement.run(key, id);
      } else {
        completeStatement.run(retainUntil, key, id);
        tracker.observe(retainUntil);
      }
    },
    peek: async (key, now): Promise<JobDedupeRecord | null> => {
      const row = selectStatement.get(key, now);
      return row === undefined ? null : recordOf(row);
    },
    release: async (key, id): Promise<void> => {
      releaseStatement.run(key, id);
    },
  };
}

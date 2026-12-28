import type { JobDedupeClaim, JobDedupeRecord, JobDedupeStore } from "@kamski-js/core";
import { assertDedupeStoreArgs } from "@kamski-js/core/internal";
import { createExpiryTracker } from "./expiry-tracker.ts";
import { decodeJobDedupeRecord, JOB_DEDUPE_MIGRATIONS } from "./job-dedupe-store.ts";
import type { SqliteDriver } from "./sqlite-driver.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";

export type SqliteJobDedupeStore = JobDedupeStore & { close(): void };

export function createSqliteJobDedupeStore(options: { path: string }): SqliteJobDedupeStore {
  const driver: SqliteDriver = openMigratedSqliteDriver(
      options.path,
      "job_dedupe",
      JOB_DEDUPE_MIGRATIONS,
    ),
    tracker = createExpiryTracker();
  tracker.reset(
    driver.prepare("SELECT MIN(expires_at) AS earliest FROM job_dedupe_keys").get()?.earliest,
  );
  const rowOf = (key: string): Record<string, unknown> | undefined =>
    driver.prepare("SELECT * FROM job_dedupe_keys WHERE key = ?").get(key);
  return {
    claim: async (key, record, now): Promise<JobDedupeClaim> => {
      assertDedupeStoreArgs(key, record.id, record.fingerprint);
      let outcome: JobDedupeClaim | undefined;
      driver.transact(() => {
        const existing = rowOf(key);
        if (existing !== undefined && (existing.expires_at as number) > now) {
          outcome = { kind: "duplicate", record: decodeJobDedupeRecord(existing) };
          return;
        }
        if (tracker.isDue(now)) {
          driver.prepare("DELETE FROM job_dedupe_keys WHERE expires_at <= ?").run(now);
        }
        driver
          .prepare(
            "INSERT INTO job_dedupe_keys (key, job_id, fingerprint, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET job_id = excluded.job_id, fingerprint = excluded.fingerprint, expires_at = excluded.expires_at",
          )
          .run(key, record.id, record.fingerprint, record.expiresAt);
        if (tracker.isDue(now)) {
          tracker.reset(
            driver.prepare("SELECT MIN(expires_at) AS earliest FROM job_dedupe_keys").get()
              ?.earliest,
          );
        }
        tracker.observe(record.expiresAt);
        outcome = { kind: "claimed" };
      });
      return outcome as JobDedupeClaim;
    },
    close: (): void => {
      driver.close();
    },
    complete: async (key, id, retainUntil, now): Promise<void> => {
      assertDedupeStoreArgs(key, id, "fingerprint");
      if (retainUntil <= now) {
        driver.prepare("DELETE FROM job_dedupe_keys WHERE key = ? AND job_id = ?").run(key, id);
        return;
      }
      driver
        .prepare("UPDATE job_dedupe_keys SET expires_at = ? WHERE key = ? AND job_id = ?")
        .run(retainUntil, key, id);
      tracker.observe(retainUntil);
    },
    peek: async (key, now): Promise<JobDedupeRecord | null> => {
      assertDedupeStoreArgs(key, "id", "fingerprint");
      const row = rowOf(key);
      if (row === undefined) {
        return null;
      }
      if ((row.expires_at as number) <= now) {
        driver.prepare("DELETE FROM job_dedupe_keys WHERE key = ?").run(key);
        return null;
      }
      return decodeJobDedupeRecord(row);
    },
    release: async (key, id): Promise<void> => {
      assertDedupeStoreArgs(key, id, "fingerprint");
      driver.prepare("DELETE FROM job_dedupe_keys WHERE key = ? AND job_id = ?").run(key, id);
    },
    scope: driver.scope,
  };
}

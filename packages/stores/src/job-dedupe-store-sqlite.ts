import type { JobDedupeClaim, JobDedupeRecord, JobDedupeStore } from "@kamski-js/core";
import { assertDedupeStoreArgs } from "@kamski-js/core/internal";
import { createExpiryTracker } from "./expiry-tracker.ts";
import { openMigratedSqliteDriver } from "./sqlite-schema.ts";
import { sqliteStoreScope } from "./sqlite-scope.ts";
import {
  JOB_DEDUPE_CLAIM_SQL,
  JOB_DEDUPE_COMPLETE_SQL,
  JOB_DEDUPE_EARLIEST_SQL,
  JOB_DEDUPE_MIGRATIONS,
  JOB_DEDUPE_RELEASE_SQL,
  JOB_DEDUPE_SELECT_SQL,
  JOB_DEDUPE_SWEEP_SQL,
  jobDedupeRecordOf,
  type JobDedupeRow,
} from "./job-dedupe-store.ts";

export interface SqliteJobDedupeStore extends JobDedupeStore {
  close(): void;
}

export interface SqliteJobDedupeStoreOptions {
  path: string;
}

export function createSqliteJobDedupeStore(
  options: SqliteJobDedupeStoreOptions,
): SqliteJobDedupeStore {
  const driver = openMigratedSqliteDriver(options.path, "job_dedupe_keys", JOB_DEDUPE_MIGRATIONS);
  const claimStatement = driver.prepare(JOB_DEDUPE_CLAIM_SQL),
    selectStatement = driver.prepare(JOB_DEDUPE_SELECT_SQL),
    completeStatement = driver.prepare(JOB_DEDUPE_COMPLETE_SQL),
    releaseStatement = driver.prepare(JOB_DEDUPE_RELEASE_SQL),
    sweepStatement = driver.prepare(JOB_DEDUPE_SWEEP_SQL),
    earliestStatement = driver.prepare(JOB_DEDUPE_EARLIEST_SQL),
    tracker = createExpiryTracker();
  tracker.reset(earliestStatement.get()?.earliest);
  return {
    scope: sqliteStoreScope(options.path),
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
      return { kind: "duplicate", record: jobDedupeRecordOf(row as unknown as JobDedupeRow) };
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
      return row === undefined ? null : jobDedupeRecordOf(row as unknown as JobDedupeRow);
    },
    release: async (key, id): Promise<void> => {
      releaseStatement.run(key, id);
    },
  };
}

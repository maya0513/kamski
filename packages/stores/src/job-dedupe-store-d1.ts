import type {
  D1DatabaseLike,
  JobDedupeClaim,
  JobDedupeRecord,
  JobDedupeStore,
} from "@kamski-js/core";
import { assertDedupeStoreArgs } from "@kamski-js/core/internal";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";
import { createD1SchemaGate } from "./d1-migration.ts";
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

export function createD1JobDedupeStore(db: D1DatabaseLike): JobDedupeStore {
  const tracker = createExpiryTracker();
  const ensureSchema = createD1SchemaGate({
    db,
    earliestSql: JOB_DEDUPE_EARLIEST_SQL,
    migrations: JOB_DEDUPE_MIGRATIONS,
    name: "job_dedupe_keys",
    tracker,
  });
  return {
    scope: "shared",
    claim: async (key, record, now): Promise<JobDedupeClaim> => {
      assertDedupeStoreArgs(key, record.id, record.fingerprint);
      await ensureSchema();
      const claim = db
        .prepare(JOB_DEDUPE_CLAIM_SQL)
        .bind(key, record.id, record.fingerprint, record.expiresAt, now);
      let claimed: Record<string, unknown>[];
      if (tracker.isDue(now)) {
        const results = await db.batch([
          db.prepare(JOB_DEDUPE_SWEEP_SQL).bind(now),
          claim,
          db.prepare(JOB_DEDUPE_EARLIEST_SQL),
        ]);
        tracker.reset(earliestFromD1Batch(results));
        claimed = (results[1] as { results: Record<string, unknown>[] }).results;
      } else {
        const results = await db.batch([claim]);
        tracker.observe(record.expiresAt);
        claimed = (results[0] as { results: Record<string, unknown>[] }).results;
      }
      if (claimed.length > 0) {
        return { kind: "claimed" };
      }
      const row = await db.prepare(JOB_DEDUPE_SELECT_SQL).bind(key, now).first<JobDedupeRow>();
      return { kind: "duplicate", record: jobDedupeRecordOf(row as JobDedupeRow) };
    },
    complete: async (key, id, retainUntil, now): Promise<void> => {
      await ensureSchema();
      if (retainUntil <= now) {
        await db.prepare(JOB_DEDUPE_RELEASE_SQL).bind(key, id).run();
      } else {
        await db.prepare(JOB_DEDUPE_COMPLETE_SQL).bind(retainUntil, key, id).run();
        tracker.observe(retainUntil);
      }
    },
    peek: async (key, now): Promise<JobDedupeRecord | null> => {
      await ensureSchema();
      const row = await db.prepare(JOB_DEDUPE_SELECT_SQL).bind(key, now).first<JobDedupeRow>();
      return row === null ? null : jobDedupeRecordOf(row);
    },
    release: async (key, id): Promise<void> => {
      await ensureSchema();
      await db.prepare(JOB_DEDUPE_RELEASE_SQL).bind(key, id).run();
    },
  };
}

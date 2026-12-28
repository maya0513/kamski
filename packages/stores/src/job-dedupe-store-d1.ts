import type {
  D1DatabaseLike,
  JobDedupeClaim,
  JobDedupeRecord,
  JobDedupeStore,
} from "@kamski-js/core";
import { assertDedupeStoreArgs } from "@kamski-js/core/internal";
import { createD1SchemaGate } from "./d1-migration.ts";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";
import { decodeJobDedupeRecord, JOB_DEDUPE_MIGRATIONS } from "./job-dedupe-store.ts";

export function createD1JobDedupeStore(db: D1DatabaseLike): JobDedupeStore {
  const tracker = createExpiryTracker(),
    ensure = createD1SchemaGate(db, "job_dedupe", {
      afterMigrate: async () => {
        const row = await db
          .prepare("SELECT MIN(expires_at) AS earliest FROM job_dedupe_keys")
          .first<{ earliest: unknown }>();
        tracker.reset(row?.earliest);
      },
      migrations: JOB_DEDUPE_MIGRATIONS,
    });
  const rowOf = async (key: string): Promise<Record<string, unknown> | null> =>
    db.prepare("SELECT * FROM job_dedupe_keys WHERE key = ?").bind(key).first();
  return {
    claim: async (key, record, now): Promise<JobDedupeClaim> => {
      assertDedupeStoreArgs(key, record.id, record.fingerprint);
      await ensure();
      const due = tracker.isDue(now),
        statements = [];
      if (due) {
        statements.push(db.prepare("DELETE FROM job_dedupe_keys WHERE expires_at <= ?").bind(now));
      }
      statements.push(
        db
          .prepare(
            "INSERT INTO job_dedupe_keys (key, job_id, fingerprint, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET job_id = excluded.job_id, fingerprint = excluded.fingerprint, expires_at = excluded.expires_at WHERE job_dedupe_keys.expires_at <= ? RETURNING job_id",
          )
          .bind(key, record.id, record.fingerprint, record.expiresAt, now),
        db.prepare("SELECT * FROM job_dedupe_keys WHERE key = ?").bind(key),
      );
      if (due) {
        statements.push(db.prepare("SELECT MIN(expires_at) AS earliest FROM job_dedupe_keys"));
      }
      const results = await db.batch(statements),
        claimIndex = due ? 1 : 0,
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
        return { kind: "duplicate" as const, record: decodeJobDedupeRecord(winner) };
      }
      tracker.observe(record.expiresAt);
      return { kind: "claimed" as const };
    },
    complete: async (key, id, retainUntil, now): Promise<void> => {
      assertDedupeStoreArgs(key, id, "fingerprint");
      await ensure();
      if (retainUntil <= now) {
        await db
          .prepare("DELETE FROM job_dedupe_keys WHERE key = ? AND job_id = ?")
          .bind(key, id)
          .run();
        return;
      }
      await db
        .prepare("UPDATE job_dedupe_keys SET expires_at = ? WHERE key = ? AND job_id = ?")
        .bind(retainUntil, key, id)
        .run();
      tracker.observe(retainUntil);
    },
    peek: async (key, now): Promise<JobDedupeRecord | null> => {
      assertDedupeStoreArgs(key, "id", "fingerprint");
      await ensure();
      const row = await rowOf(key);
      if (row === null) {
        return null;
      }
      if ((row.expires_at as number) <= now) {
        await db.prepare("DELETE FROM job_dedupe_keys WHERE key = ?").bind(key).run();
        return null;
      }
      return decodeJobDedupeRecord(row);
    },
    release: async (key, id): Promise<void> => {
      assertDedupeStoreArgs(key, id, "fingerprint");
      await ensure();
      await db
        .prepare("DELETE FROM job_dedupe_keys WHERE key = ? AND job_id = ?")
        .bind(key, id)
        .run();
    },
    scope: "shared",
  };
}

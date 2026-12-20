import type {
  D1DatabaseLike,
  JobDedupeClaim,
  JobDedupeRecord,
  JobDedupeStore,
} from "@kamski-js/core";
import { assertDedupeStoreArgs } from "@kamski-js/core/internal";
import { createExpiryTracker, earliestFromD1Batch } from "./expiry-tracker.ts";
import { createD1SchemaGate } from "./d1-migration.ts";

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

interface DedupeRow {
  expires_at: number;
  fingerprint: string;
  job_id: string;
}

function recordOf(row: DedupeRow): JobDedupeRecord {
  return { expiresAt: row.expires_at, fingerprint: row.fingerprint, id: row.job_id };
}

export function createD1JobDedupeStore(db: D1DatabaseLike): JobDedupeStore {
  const tracker = createExpiryTracker();
  const ensureSchema = createD1SchemaGate({
    db,
    earliestSql: EARLIEST_SQL,
    migrations: MIGRATIONS,
    name: "job_dedupe_keys",
    tracker,
  });
  return {
    claim: async (key, record, now): Promise<JobDedupeClaim> => {
      assertDedupeStoreArgs(key, record.id, record.fingerprint);
      await ensureSchema();
      const claim = db
        .prepare(CLAIM_SQL)
        .bind(key, record.id, record.fingerprint, record.expiresAt, now);
      let claimed: Record<string, unknown>[];
      if (tracker.isDue(now)) {
        const results = await db.batch([
          db.prepare(SWEEP_SQL).bind(now),
          claim,
          db.prepare(EARLIEST_SQL),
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
      const row = await db.prepare(SELECT_SQL).bind(key, now).first<DedupeRow>();
      return { kind: "duplicate", record: recordOf(row as DedupeRow) };
    },
    complete: async (key, id, retainUntil, now): Promise<void> => {
      await ensureSchema();
      if (retainUntil <= now) {
        await db.prepare(RELEASE_SQL).bind(key, id).run();
      } else {
        await db.prepare(COMPLETE_SQL).bind(retainUntil, key, id).run();
        tracker.observe(retainUntil);
      }
    },
    peek: async (key, now): Promise<JobDedupeRecord | null> => {
      await ensureSchema();
      const row = await db.prepare(SELECT_SQL).bind(key, now).first<DedupeRow>();
      return row === null ? null : recordOf(row);
    },
    release: async (key, id): Promise<void> => {
      await ensureSchema();
      await db.prepare(RELEASE_SQL).bind(key, id).run();
    },
  };
}

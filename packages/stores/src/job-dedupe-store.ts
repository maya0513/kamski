import type { JobDedupeRecord } from "@kamski-js/core";

export type {
  DeferredJobDedupeStore,
  JobDedupeClaim,
  JobDedupeRecord,
  JobDedupeStore,
} from "@kamski-js/core";
export { createMemoryJobDedupeStore, defineDeferredJobDedupeStore } from "@kamski-js/core";

export const JOB_DEDUPE_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS job_dedupe_keys (key TEXT PRIMARY KEY, job_id TEXT NOT NULL, fingerprint TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  ],
  ["CREATE INDEX IF NOT EXISTS job_dedupe_keys_expires_at ON job_dedupe_keys (expires_at)"],
];

export function decodeJobDedupeRecord(row: Record<string, unknown>): JobDedupeRecord {
  return {
    expiresAt: Number(row.expires_at),
    fingerprint: String(row.fingerprint),
    id: String(row.job_id),
  };
}

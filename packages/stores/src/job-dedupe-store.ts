import type { JobDedupeRecord } from "@kamski-js/core";

export const JOB_DEDUPE_CLAIM_SQL =
  "INSERT INTO job_dedupe_keys (key, job_id, fingerprint, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET job_id = excluded.job_id, fingerprint = excluded.fingerprint, expires_at = excluded.expires_at WHERE job_dedupe_keys.expires_at <= ? RETURNING job_id";
export const JOB_DEDUPE_SELECT_SQL =
  "SELECT job_id, fingerprint, expires_at FROM job_dedupe_keys WHERE key = ? AND expires_at > ?";
export const JOB_DEDUPE_COMPLETE_SQL =
  "UPDATE job_dedupe_keys SET expires_at = ? WHERE key = ? AND job_id = ?";
export const JOB_DEDUPE_RELEASE_SQL = "DELETE FROM job_dedupe_keys WHERE key = ? AND job_id = ?";
export const JOB_DEDUPE_SWEEP_SQL = "DELETE FROM job_dedupe_keys WHERE expires_at <= ?";
export const JOB_DEDUPE_EARLIEST_SQL = "SELECT MIN(expires_at) AS earliest FROM job_dedupe_keys";
export const JOB_DEDUPE_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS job_dedupe_keys (key TEXT PRIMARY KEY, job_id TEXT NOT NULL, fingerprint TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  ],
  ["CREATE INDEX IF NOT EXISTS job_dedupe_keys_expires_at ON job_dedupe_keys (expires_at)"],
];

export interface JobDedupeRow {
  expires_at: number;
  fingerprint: string;
  job_id: string;
}

export function jobDedupeRecordOf(row: JobDedupeRow): JobDedupeRecord {
  return { expiresAt: row.expires_at, fingerprint: row.fingerprint, id: row.job_id };
}

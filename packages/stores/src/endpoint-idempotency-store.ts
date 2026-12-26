import type { EndpointIdempotencyRecord, StoredEndpointResponse } from "@kamski-js/core";

export const ENDPOINT_IDEMPOTENCY_CLAIM_SQL =
  "INSERT INTO endpoint_idempotency_keys (key, claim_id, fingerprint, expires_at, response_status, response_headers, response_body) VALUES (?, ?, ?, ?, NULL, NULL, NULL) ON CONFLICT(key) DO UPDATE SET claim_id = excluded.claim_id, fingerprint = excluded.fingerprint, expires_at = excluded.expires_at, response_status = NULL, response_headers = NULL, response_body = NULL WHERE endpoint_idempotency_keys.expires_at <= ? RETURNING claim_id";
export const ENDPOINT_IDEMPOTENCY_SELECT_SQL =
  "SELECT claim_id, fingerprint, expires_at, response_status, response_headers, response_body FROM endpoint_idempotency_keys WHERE key = ? AND expires_at > ?";
export const ENDPOINT_IDEMPOTENCY_COMPLETE_SQL =
  "UPDATE endpoint_idempotency_keys SET expires_at = ?, response_status = ?, response_headers = ?, response_body = ? WHERE key = ? AND claim_id = ?";
export const ENDPOINT_IDEMPOTENCY_RELEASE_SQL =
  "DELETE FROM endpoint_idempotency_keys WHERE key = ? AND claim_id = ?";
export const ENDPOINT_IDEMPOTENCY_SWEEP_SQL =
  "DELETE FROM endpoint_idempotency_keys WHERE expires_at <= ?";
export const ENDPOINT_IDEMPOTENCY_EARLIEST_SQL =
  "SELECT MIN(expires_at) AS earliest FROM endpoint_idempotency_keys";
export const ENDPOINT_IDEMPOTENCY_EVICT_SQL =
  "DELETE FROM endpoint_idempotency_keys WHERE key IN (SELECT key FROM endpoint_idempotency_keys WHERE key <> ? ORDER BY expires_at ASC, key ASC LIMIT (SELECT MAX(0, COUNT(*) - ? + CASE WHEN EXISTS (SELECT 1 FROM endpoint_idempotency_keys WHERE key = ?) THEN 0 ELSE 1 END) FROM endpoint_idempotency_keys))";
export const ENDPOINT_IDEMPOTENCY_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS endpoint_idempotency_keys (key TEXT PRIMARY KEY, claim_id TEXT NOT NULL, fingerprint TEXT NOT NULL, expires_at INTEGER NOT NULL, response_status INTEGER, response_headers TEXT, response_body TEXT)",
  ],
  [
    "CREATE INDEX IF NOT EXISTS endpoint_idempotency_keys_expires_at ON endpoint_idempotency_keys (expires_at)",
  ],
];

export interface EndpointIdempotencyRow {
  claim_id: string;
  expires_at: number;
  fingerprint: string;
  response_body: string | null;
  response_headers: string | null;
  response_status: number | null;
}

function responseOf(row: EndpointIdempotencyRow): StoredEndpointResponse | null {
  if (row.response_status === null) {
    return null;
  }
  let headers: unknown;
  try {
    headers = JSON.parse(row.response_headers ?? "") as unknown;
  } catch {
    headers = undefined;
  }
  if (
    typeof row.response_body !== "string" ||
    !Array.isArray(headers) ||
    !headers.every(
      (header) =>
        Array.isArray(header) &&
        header.length === 2 &&
        typeof header[0] === "string" &&
        typeof header[1] === "string",
    )
  ) {
    throw new Error(
      "endpoint idempotency store record is corrupted: the stored response does not carry a body and [name, value] header pairs, so delete the row or restore the database from a consistent copy",
    );
  }
  return {
    body: row.response_body,
    headers: headers as [string, string][],
    status: row.response_status,
  };
}

export function endpointIdempotencyRecordOf(
  row: EndpointIdempotencyRow,
): EndpointIdempotencyRecord {
  return {
    expiresAt: row.expires_at,
    fingerprint: row.fingerprint,
    id: row.claim_id,
    response: responseOf(row),
  };
}

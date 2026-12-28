import type { EndpointIdempotencyRecord, StoredEndpointResponse } from "@kamski-js/core";

export type {
  DeferredEndpointIdempotencyStore,
  EndpointIdempotencyClaim,
  EndpointIdempotencyRecord,
  EndpointIdempotencyStore,
  StoredEndpointResponse,
} from "@kamski-js/core";
export {
  createMemoryEndpointIdempotencyStore,
  defineDeferredEndpointIdempotencyStore,
} from "@kamski-js/core";

export const ENDPOINT_IDEMPOTENCY_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS endpoint_idempotency_keys (key TEXT PRIMARY KEY, claim_id TEXT NOT NULL, fingerprint TEXT NOT NULL, expires_at INTEGER NOT NULL, response_status INTEGER, response_headers TEXT, response_body TEXT)",
  ],
  [
    "CREATE INDEX IF NOT EXISTS endpoint_idempotency_keys_expires_at ON endpoint_idempotency_keys (expires_at)",
  ],
];

export function assertMaxEntries(factory: string, maxEntries: number): number {
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error(`${factory} maxEntries must be a positive integer`);
  }
  return maxEntries;
}

function corruptRecord(): Error {
  return new Error(
    "endpoint idempotency record is corrupted: fix or delete that row in endpoint_idempotency_keys, then retry",
  );
}

export function decodeEndpointResponse(
  row: Record<string, unknown>,
): StoredEndpointResponse | null {
  const status = row.response_status,
    headers = row.response_headers,
    body = row.response_body;
  if (status === null && headers === null && body === null) {
    return null;
  }
  if (
    typeof status !== "number" ||
    !Number.isInteger(status) ||
    status < 100 ||
    status > 599 ||
    typeof headers !== "string" ||
    typeof body !== "string"
  ) {
    throw corruptRecord();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(headers);
  } catch {
    throw corruptRecord();
  }
  if (
    !Array.isArray(parsed) ||
    parsed.some(
      (pair) =>
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== "string" ||
        pair[0].length === 0 ||
        typeof pair[1] !== "string",
    )
  ) {
    throw corruptRecord();
  }
  return {
    body,
    headers: parsed as [string, string][],
    status,
  };
}

export function decodeEndpointRecord(row: Record<string, unknown>): EndpointIdempotencyRecord {
  return {
    expiresAt: row.expires_at as number,
    fingerprint: row.fingerprint as string,
    id: row.claim_id as string,
    response: decodeEndpointResponse(row),
  };
}

import {
  DECLARED_ERROR_HEADER,
  type EndpointIdempotencyRecord,
  type EndpointIdempotencyStore,
} from "@kamski-js/core";
import { registerGuardedStore } from "@kamski-js/core/internal";
import type { Endpoint } from "./endpoint.ts";
import { isIdempotencyStore } from "./idempotency-declaration.ts";
import { json } from "./json.ts";

const HOP_BY_HOP = new Set([
  "connection",
  "content-length",
  "idempotency-replayed",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function encodeValue(value: unknown, path: string, context: string, seen: Set<object>): string {
  const fail = (reason: string): never => {
    throw new Error(
      `${context} idempotency fingerprint cannot encode input at ${path}: ${reason}, so declare input schemas whose validated output is JSON data`,
    );
  };
  if (value === null) {
    return "null";
  }
  switch (typeof value) {
    case "boolean": {
      return value ? "true" : "false";
    }
    case "number": {
      if (!Number.isFinite(value)) {
        return fail("the validated value is not a finite number");
      }
      return JSON.stringify(value === 0 ? 0 : value);
    }
    case "string": {
      return JSON.stringify(value);
    }
    case "bigint": {
      return `{"$bigint":${JSON.stringify(String(value))}}`;
    }
    case "undefined": {
      return '{"$undefined":true}';
    }
    case "object": {
      break;
    }
    default: {
      return fail(
        "the validated value is not null, a boolean, a finite number, a string, an array, or a plain object",
      );
    }
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return fail("the validated value is an invalid date");
    }
    return `{"$date":${JSON.stringify(value.toISOString())}}`;
  }
  if (seen.has(value)) {
    return fail("the validated value is circular");
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const parts: string[] = [];
      for (let index = 0; index < value.length; index += 1) {
        parts.push(encodeValue(value[index], `${path}[${index}]`, context, seen));
      }
      return `[${parts.join(",")}]`;
    }
    const prototype = Object.getPrototypeOf(value) as unknown;
    if (prototype !== Object.prototype && prototype !== null) {
      return fail("the validated value is not a plain object");
    }
    const parts: string[] = [];
    for (const key of Object.keys(value).toSorted()) {
      const field = (value as Record<string, unknown>)[key];
      if (field !== undefined) {
        parts.push(`${JSON.stringify(key)}:${encodeValue(field, `${path}.${key}`, context, seen)}`);
      }
    }
    return `{${parts.join(",")}}`;
  } finally {
    seen.delete(value);
  }
}

export async function idempotencyFingerprint(
  endpoint: Endpoint,
  input: {
    body?: unknown;
    headers: unknown;
    params: unknown;
    query: unknown;
  },
  context: string,
): Promise<string> {
  const fields: Record<string, unknown> = {
    headers: input.headers,
    method: endpoint.method,
    params: input.params,
    path: endpoint.path,
    query: input.query,
  };
  if (input.body !== undefined) {
    fields.body = input.body;
  }
  return sha256Hex(encodeValue(fields, "input", context, new Set()));
}

function declaredError(status: number, error: string): Response {
  const response = json(status, { error });
  response.headers.set(DECLARED_ERROR_HEADER, "1");
  return response;
}

function replayResponse(record: EndpointIdempotencyRecord): Response {
  const stored = record.response as NonNullable<EndpointIdempotencyRecord["response"]>;
  const headers = new Headers(stored.headers as [string, string][]);
  headers.set("idempotency-replayed", "true");
  return new Response(stored.body === "" ? null : stored.body, {
    headers,
    status: stored.status,
  });
}

function duplicateResponse(record: EndpointIdempotencyRecord, fingerprint: string): Response {
  if (record.fingerprint !== fingerprint) {
    return declaredError(422, "idempotency_key_reused");
  }
  if (record.response === null) {
    return declaredError(409, "idempotency_in_progress");
  }
  return replayResponse(record);
}

export interface PrepareIdempotencyArgs {
  context: string;
  ctx: unknown;
  declaredHeaderNames: readonly string[];
  endpoint: Endpoint;
  input: { body?: unknown; headers: unknown; params: unknown; query: unknown };
  notifyStoreError: (error: unknown) => void;
  request: Request;
  resolved: readonly unknown[];
}

export type PreparedIdempotency =
  | { kind: "none" }
  | { kind: "response"; response: Response }
  | {
      declaration: NonNullable<Endpoint["idempotency"]>;
      endpoint: Endpoint;
      fingerprint: string;
      id: string;
      kind: "ready";
      notifyStoreError: (error: unknown) => void;
      store: EndpointIdempotencyStore;
      storeKey: string;
    };

export async function prepareIdempotency(
  args: PrepareIdempotencyArgs,
): Promise<PreparedIdempotency> {
  const declaration = args.endpoint.idempotency;
  const key = args.request.headers.get("idempotency-key");
  if (declaration === undefined) {
    if (
      key !== null &&
      !args.declaredHeaderNames.some((name) => name.toLowerCase() === "idempotency-key")
    ) {
      return { kind: "response", response: json(400, { error: "idempotency_key_not_declared" }) };
    }
    return { kind: "none" };
  }
  if (key === null || key === "") {
    return { kind: "response", response: declaredError(400, "idempotency_key_required") };
  }
  if (!/^[!-~]{1,512}$/u.test(key)) {
    return { kind: "response", response: declaredError(400, "idempotency_key_invalid") };
  }
  const principal: unknown = await declaration.principal(
    args.input as never,
    args.ctx as never,
    args.resolved as never,
  );
  if (typeof principal !== "string" || principal === "" || principal.length > 512) {
    throw new Error(
      `${args.context} idempotency.principal returned a value outside a non-empty string of at most 512 characters`,
    );
  }
  const store = resolveStore(args, declaration.store);
  const fingerprint = await idempotencyFingerprint(args.endpoint, args.input, args.context);
  const storeKey = await sha256Hex(
    `endpoint\u0000${args.endpoint.method} ${args.endpoint.path}\u0000${principal}\u0000${key}`,
  );
  const existing = await store.peek(storeKey, Date.now());
  if (existing !== null) {
    return { kind: "response", response: duplicateResponse(existing, fingerprint) };
  }
  return {
    declaration,
    endpoint: args.endpoint,
    fingerprint,
    id: globalThis.crypto.randomUUID(),
    kind: "ready",
    notifyStoreError: args.notifyStoreError,
    store,
    storeKey,
  };
}

export async function claimIdempotency(prepared: PreparedIdempotency): Promise<Response | null> {
  if (prepared.kind !== "ready") {
    return null;
  }
  const now = Date.now();
  const claim = await prepared.store.claim(
    prepared.storeKey,
    {
      expiresAt: now + prepared.declaration.retainPendingMs,
      fingerprint: prepared.fingerprint,
      id: prepared.id,
    },
    now,
  );
  if (claim.kind === "duplicate") {
    return duplicateResponse(claim.record, prepared.fingerprint);
  }
  return null;
}

export async function releaseIdempotency(prepared: PreparedIdempotency): Promise<void> {
  if (prepared.kind !== "ready") {
    return;
  }
  try {
    await prepared.store.release(prepared.storeKey, prepared.id);
  } catch (error) {
    prepared.notifyStoreError(error);
  }
}

function resolveStore(
  args: PrepareIdempotencyArgs,
  declared: EndpointIdempotencyStore | ((ctx: never) => EndpointIdempotencyStore),
): EndpointIdempotencyStore {
  if (typeof declared !== "function") {
    return declared;
  }
  const store: unknown = declared(args.ctx as never);
  if (!isIdempotencyStore(store)) {
    throw new Error(
      `${args.context} idempotency.store must resolve to an endpoint idempotency store with claim, complete, peek, release, and a scope`,
    );
  }
  registerGuardedStore(
    "endpoint idempotency store",
    `${args.context} idempotency`,
    (store as EndpointIdempotencyStore).scope,
  );
  return store as EndpointIdempotencyStore;
}

export async function settleIdempotency(
  prepared: PreparedIdempotency,
  response: Response,
): Promise<void> {
  if (prepared.kind !== "ready") {
    return;
  }
  const { declaration, store, storeKey } = prepared;
  const storable =
    response.status === prepared.endpoint.status ||
    response.headers.get(DECLARED_ERROR_HEADER) === "1";
  let body = "";
  if (storable) {
    try {
      body = await response.clone().text();
    } catch {
      body = "";
    }
  }
  if (!storable || new TextEncoder().encode(body).length > declaration.maxStoredResponseBytes) {
    await releaseIdempotency(prepared);
    return;
  }
  const headers: [string, string][] = [];
  for (const [name, value] of response.headers) {
    if (!HOP_BY_HOP.has(name)) {
      headers.push([name, value]);
    }
  }
  const now = Date.now();
  try {
    await store.complete(
      storeKey,
      prepared.id,
      { body, headers, status: response.status },
      now + declaration.retainCompletedMs,
      now,
    );
  } catch (error) {
    prepared.notifyStoreError(error);
  }
}

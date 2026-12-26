import { DECLARED_ERROR_HEADER, type EndpointIdempotencyStore } from "@kamski-js/core";
import { isEndpointIdempotencyStore, registerGuardedStore } from "@kamski-js/core/internal";
import type { Endpoint, EndpointInput } from "./endpoint.ts";
import { json } from "./json.ts";

export {
  assertIdempotencyDeclaration,
  mergeIdempotencyErrors,
  type IdempotencyDeclaration,
  type IdempotencyErrors,
  type RuntimeIdempotency,
} from "./idempotency-declaration.ts";

const encoder = new TextEncoder();
const KEY_PATTERN = /^[\u0021-\u007E]{1,512}$/u;
const UNSTORED_HEADERS = new Set([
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

function declaredErrorResponse(status: number, error: string): Response {
  return Response.json({ error }, { headers: { [DECLARED_ERROR_HEADER]: "1" }, status });
}

interface CanonicalState {
  context: string;
  seen: Set<object>;
}

function canonicalError(state: CanonicalState, path: string, detail: string): TypeError {
  return new TypeError(
    `${state.context} idempotency fingerprint cannot encode input at ${path}: ${detail}, so declare input schemas whose validated output is JSON data`,
  );
}

function canonicalScalar(state: CanonicalState, value: unknown, path: string): string | null {
  if (value === null) {
    return "null";
  }
  if (value === undefined) {
    return '{"$undefined":true}';
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw canonicalError(state, path, "the validated value is not a finite number");
    }
    return JSON.stringify(value === 0 ? 0 : value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "bigint") {
    return `{"$bigint":${JSON.stringify(String(value))}}`;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw canonicalError(state, path, "the validated value is an invalid date");
    }
    return `{"$date":${JSON.stringify(value.toISOString())}}`;
  }
  if (typeof value !== "object") {
    throw canonicalError(
      state,
      path,
      "the validated value is not null, a boolean, a finite number, a string, an array, or a plain object",
    );
  }
  return null;
}

function canonicalValue(state: CanonicalState, value: unknown, path: string): string {
  const scalar = canonicalScalar(state, value, path);
  if (scalar !== null) {
    return scalar;
  }
  const object = value as object;
  if (state.seen.has(object)) {
    throw canonicalError(state, path, "the validated value is circular");
  }
  state.seen.add(object);
  try {
    if (Array.isArray(object)) {
      const parts: string[] = [];
      for (let index = 0; index < object.length; index += 1) {
        parts.push(
          Object.hasOwn(object, index)
            ? canonicalValue(state, object[index], `${path}[${index}]`)
            : '{"$undefined":true}',
        );
      }
      return `[${parts.join(",")}]`;
    }
    const prototype: unknown = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null) {
      throw canonicalError(state, path, "the validated value is not a plain object");
    }
    const record = object as Record<string, unknown>,
      parts: string[] = [];
    for (const key of Object.keys(record).toSorted()) {
      if (record[key] !== undefined) {
        parts.push(
          `${JSON.stringify(key)}:${canonicalValue(state, record[key], `${path}.${key}`)}`,
        );
      }
    }
    return `{${parts.join(",")}}`;
  } finally {
    state.seen.delete(object);
  }
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function resolveStore(context: string, declared: unknown, ctx: unknown): EndpointIdempotencyStore {
  const store =
    typeof declared === "function" ? (declared as (ctx: unknown) => unknown)(ctx) : declared;
  if (!isEndpointIdempotencyStore(store)) {
    throw new Error(
      `${context} idempotency.store must resolve to an endpoint idempotency store with claim, peek, complete, and release, declaring scope "process", "host", or "shared" naming how widely its state is shared`,
    );
  }
  registerGuardedStore("endpoint idempotency store", `${context} idempotency`, store.scope);
  return store;
}

async function principalOf(args: {
  context: string;
  ctx: unknown;
  input: EndpointInput;
  principal: unknown;
  resolved: readonly unknown[];
}): Promise<string> {
  const principal = await (
    args.principal as (
      input: EndpointInput,
      ctx: unknown,
      resolved: readonly unknown[],
    ) => Promise<string> | string
  )(args.input, args.ctx, args.resolved);
  if (typeof principal !== "string" || principal === "" || principal.length > 512) {
    throw new Error(
      `${args.context} idempotency.principal returned a value outside a non-empty string of at most 512 characters: return the authenticated principal identity the key is scoped to, such as the session user id`,
    );
  }
  return principal;
}

function replayResponse(stored: {
  body: string;
  headers: readonly (readonly [string, string])[];
  status: number;
}): Response {
  const headers = new Headers(stored.headers as [string, string][]);
  headers.set("idempotency-replayed", "true");
  return new Response(stored.status === 204 || stored.status === 205 ? null : stored.body, {
    headers,
    status: stored.status,
  });
}

async function settleClaim(args: {
  claimId: string;
  context: string;
  endpoint: Endpoint;
  maxStoredResponseBytes: number;
  notifyStoreError(error: unknown): void;
  response: Response;
  retainCompletedMs: number;
  store: EndpointIdempotencyStore;
  storeKey: string;
}): Promise<void> {
  const { response } = args,
    storable =
      (response.status === args.endpoint.status ||
        response.headers.get(DECLARED_ERROR_HEADER) === "1") &&
      !(args.endpoint.rateLimits !== undefined && response.status === 429);
  try {
    if (!storable) {
      await args.store.release(args.storeKey, args.claimId);
      return;
    }
    const body = await response.clone().text();
    if (encoder.encode(body).length > args.maxStoredResponseBytes) {
      await args.store.release(args.storeKey, args.claimId);
      return;
    }
    const headers: [string, string][] = [];
    for (const [name, value] of response.headers) {
      if (!UNSTORED_HEADERS.has(name.toLowerCase())) {
        headers.push([name, value]);
      }
    }
    const now = Date.now();
    await args.store.complete(
      args.storeKey,
      args.claimId,
      { body, headers, status: response.status },
      now + args.retainCompletedMs,
      now,
    );
  } catch (error) {
    args.notifyStoreError(error);
  }
}

async function invokeOrRelease(args: {
  claimId: string;
  invoke(): Promise<Response>;
  notifyStoreError(error: unknown): void;
  store: EndpointIdempotencyStore;
  storeKey: string;
}): Promise<Response> {
  try {
    return await args.invoke();
  } catch (error) {
    try {
      await args.store.release(args.storeKey, args.claimId);
    } catch (releaseError) {
      args.notifyStoreError(releaseError);
    }
    throw error;
  }
}

export async function invokeWithIdempotency(args: {
  context: string;
  ctx: unknown;
  declaredHeaderNames: readonly string[];
  endpoint: Endpoint;
  input: EndpointInput;
  invoke(): Promise<Response>;
  notifyStoreError(error: unknown): void;
  request: Request;
  resolved: readonly unknown[];
}): Promise<Response> {
  const { endpoint } = args,
    key = args.request.headers.get("idempotency-key");
  if (endpoint.idempotency === undefined) {
    if (
      key !== null &&
      !args.declaredHeaderNames.some((name) => name.toLowerCase() === "idempotency-key")
    ) {
      return json(400, { error: "idempotency_key_not_declared" });
    }
    return args.invoke();
  }
  if (key === null || key === "") {
    return declaredErrorResponse(400, "idempotency_key_required");
  }
  if (!KEY_PATTERN.test(key)) {
    return declaredErrorResponse(400, "idempotency_key_invalid");
  }
  const declaration = endpoint.idempotency,
    principal = await principalOf({
      context: args.context,
      ctx: args.ctx,
      input: args.input,
      principal: declaration.principal,
      resolved: args.resolved,
    }),
    fingerprint = await sha256Hex(
      canonicalValue(
        { context: args.context, seen: new Set() },
        {
          body: args.input.body,
          headers: args.input.headers,
          method: endpoint.method,
          params: args.input.params,
          path: endpoint.path,
          query: args.input.query,
        },
        "input",
      ),
    ),
    storeKey = await sha256Hex(
      `endpoint\u0000${endpoint.method} ${endpoint.path}\u0000${principal}\u0000${key}`,
    ),
    store = resolveStore(args.context, declaration.store, args.ctx),
    claimId = crypto.randomUUID(),
    now = Date.now(),
    claim = await store.claim(
      storeKey,
      { expiresAt: now + declaration.retainPendingMs, fingerprint, id: claimId },
      now,
    );
  if (claim.kind === "duplicate") {
    if (claim.record.fingerprint !== fingerprint) {
      return declaredErrorResponse(422, "idempotency_key_reused");
    }
    if (claim.record.response === null) {
      return declaredErrorResponse(409, "idempotency_in_progress");
    }
    return replayResponse(claim.record.response);
  }
  const response = await invokeOrRelease({ claimId, store, storeKey, ...args });
  await settleClaim({
    claimId,
    context: args.context,
    endpoint,
    maxStoredResponseBytes: declaration.maxStoredResponseBytes,
    notifyStoreError: (error: unknown): void => {
      args.notifyStoreError(error);
    },
    response,
    retainCompletedMs: declaration.retainCompletedMs,
    store,
    storeKey,
  });
  return response;
}

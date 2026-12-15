import { DECLARED_ERROR_HEADER } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import { requestClientIp } from "@kamski-js/core/internal";
import type { RateLimitDecision, RateLimitStore } from "@kamski-js/stores";
import type { EndpointInput, InputOf, InputSpec } from "./endpoint.ts";

export interface RateLimitKeyInfo {
  clientIp: string | undefined;
}

export type RateLimitKey<S extends InputSpec, Ctx> =
  | "ip"
  | "session"
  | ((input: InputOf<S>, ctx: Readonly<Ctx>, info: RateLimitKeyInfo) => Promise<string> | string);

export interface RateLimitDeclaration<S extends InputSpec, Ctx> {
  count?: "failures" | "requests" | undefined;
  key: RateLimitKey<S, Ctx>;
  limit: number;
  resetOnSuccess?: boolean | undefined;
  store: RateLimitStore | ((ctx: Readonly<Ctx>) => RateLimitStore);
  windowSeconds: number;
}

export interface RuntimeRateLimit {
  count: "failures" | "requests";
  key: unknown;
  keyKind: "custom" | "ip" | "session";
  limit: number;
  resetOnSuccess: boolean;
  sessionIndex: number;
  store: unknown;
  windowMs: number;
  windowSeconds: number;
}

export const rateLimitedSchema = v.object({ error: v.literal("rate_limited") });

export interface RateLimitedErrors {
  429: {
    description: string;
    headers: {
      "retry-after": { description: string; required: true };
    };
    schema: typeof rateLimitedSchema;
  };
}

export function rateLimitedErrorDeclaration(): RateLimitedErrors[429] {
  return {
    description: "Too many requests.",
    headers: {
      "retry-after": { description: "Seconds to wait before retrying.", required: true },
    },
    schema: rateLimitedSchema,
  };
}

const DECLARATION_KEYS = new Set([
  "count",
  "key",
  "limit",
  "resetOnSuccess",
  "store",
  "windowSeconds",
]);
const STORE_METHODS = ["consume", "peek", "record", "reset"] as const;
const MAX_KEY_LENGTH = 512;

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isRateLimitStore(value: unknown): value is RateLimitStore {
  return (
    isObjectLike(value) && STORE_METHODS.every((method) => typeof value[method] === "function")
  );
}

function assertLimitField(value: Record<string, unknown>, context: string): number {
  const { limit } = value;
  if (typeof limit !== "number") {
    throw new TypeError(
      `${context} declares rateLimit.limit ${String(limit)}: the limit is a positive integer`,
    );
  }
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(
      `${context} declares rateLimit.limit ${String(limit)}: the limit is a positive integer`,
    );
  }
  return limit;
}

function assertWindowField(value: Record<string, unknown>, context: string): number {
  const { windowSeconds } = value;
  if (typeof windowSeconds !== "number") {
    throw new TypeError(
      `${context} declares rateLimit.windowSeconds ${String(windowSeconds)}: the window is a positive number of seconds`,
    );
  }
  if (!Number.isFinite(windowSeconds) || Math.round(windowSeconds * 1000) < 1) {
    throw new Error(
      `${context} declares rateLimit.windowSeconds ${String(windowSeconds)}: the window is a positive number of seconds`,
    );
  }
  return windowSeconds;
}

function assertKeyField(
  value: Record<string, unknown>,
  context: string,
): RuntimeRateLimit["keyKind"] {
  const { key } = value;
  if (key === "ip" || key === "session") {
    return key;
  }
  if (typeof key === "function") {
    return "custom";
  }
  if (typeof key !== "string") {
    throw new TypeError(
      `${context} declares rateLimit.key outside "ip", "session", and a key function`,
    );
  }
  throw new Error(`${context} declares rateLimit.key outside "ip", "session", and a key function`);
}

function assertCountFields(
  value: Record<string, unknown>,
  context: string,
): { count: RuntimeRateLimit["count"]; resetOnSuccess: boolean } {
  const { count, resetOnSuccess } = value;
  if (count !== undefined && typeof count !== "string") {
    throw new TypeError(`${context} declares rateLimit.count outside "requests" and "failures"`);
  }
  if (count !== undefined && count !== "failures" && count !== "requests") {
    throw new Error(`${context} declares rateLimit.count outside "requests" and "failures"`);
  }
  if (resetOnSuccess !== undefined && typeof resetOnSuccess !== "boolean") {
    throw new TypeError(`${context} declares rateLimit.resetOnSuccess as a non-boolean`);
  }
  if (resetOnSuccess === true && count !== "failures") {
    throw new Error(
      `${context} declares rateLimit.resetOnSuccess beside request counting: resetOnSuccess belongs to count: "failures"`,
    );
  }
  return { count: count ?? "requests", resetOnSuccess: resetOnSuccess ?? false };
}

export function assertRateLimitDeclaration(
  value: unknown,
  context: string,
): RuntimeRateLimit | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isObjectLike(value)) {
    throw new TypeError(
      `${context} declares rateLimit as a non-object: declare limit, windowSeconds, key, and store`,
    );
  }
  for (const key of Object.keys(value)) {
    if (!DECLARATION_KEYS.has(key)) {
      throw new Error(
        `${context} declares rateLimit with an unknown field "${key}": known fields are ${[...DECLARATION_KEYS].join(", ")}`,
      );
    }
  }
  const limit = assertLimitField(value, context),
    windowSeconds = assertWindowField(value, context),
    keyKind = assertKeyField(value, context),
    { count, resetOnSuccess } = assertCountFields(value, context),
    { key, store } = value;
  if (typeof store !== "function" && !isRateLimitStore(store)) {
    throw new TypeError(
      `${context} declares rateLimit.store outside a rate limit store and a function returning one from ctx`,
    );
  }
  return Object.freeze({
    count,
    key,
    keyKind,
    limit,
    resetOnSuccess,
    sessionIndex: -1,
    store,
    windowMs: Math.round(windowSeconds * 1000),
    windowSeconds,
  });
}

export interface PreparedRateLimit {
  key: string;
  store: RateLimitStore;
}

async function sessionKeyPart(resolved: readonly unknown[], sessionIndex: number): Promise<string> {
  const session = resolved[sessionIndex];
  if (!isObjectLike(session) || typeof session.id !== "string" || session.id.length === 0) {
    throw new Error('rateLimit key "session" resolved without a session id');
  }
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(session.id),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function rawKeyFor(args: {
  context: string;
  ctx: unknown;
  input: EndpointInput;
  rateLimit: RuntimeRateLimit;
  request: Request;
  resolved: readonly unknown[];
}): Promise<string> {
  const { rateLimit } = args,
    clientIp = requestClientIp(args.request);
  if (rateLimit.keyKind === "ip") {
    if (clientIp === undefined) {
      throw new Error(
        `${args.context} declares rateLimit key "ip" and the request carries no client ip: the transport attaches the socket peer on Node, trustedClientIpHeader names the header a trusted proxy or edge sets, and setClientIp attaches the address in a custom adapter`,
      );
    }
    return clientIp;
  }
  if (rateLimit.keyKind === "session") {
    return sessionKeyPart(args.resolved, rateLimit.sessionIndex);
  }
  const keyFn = rateLimit.key as (
      input: EndpointInput,
      ctx: unknown,
      info: RateLimitKeyInfo,
    ) => Promise<string> | string,
    rawKey = await keyFn(args.input, args.ctx, { clientIp });
  if (typeof rawKey !== "string" || rawKey.length === 0 || rawKey.length > MAX_KEY_LENGTH) {
    throw new Error(
      `${args.context} rateLimit key function returned a value outside a non-empty string within the key length bound`,
    );
  }
  return rawKey;
}

export async function prepareRateLimit(args: {
  context: string;
  ctx: unknown;
  input: EndpointInput;
  rateLimit: RuntimeRateLimit;
  request: Request;
  resolved: readonly unknown[];
}): Promise<PreparedRateLimit> {
  const rawKey = await rawKeyFor(args),
    store =
      typeof args.rateLimit.store === "function"
        ? (args.rateLimit.store as (ctx: unknown) => unknown)(args.ctx)
        : args.rateLimit.store;
  if (!isRateLimitStore(store)) {
    throw new Error(
      `${args.context} rateLimit store must resolve to a rate limit store with consume, peek, record, and reset methods`,
    );
  }
  return { key: `${args.context}\u0000${args.rateLimit.keyKind}\u0000${rawKey}`, store };
}

export function assertRateLimitDecision(
  decision: RateLimitDecision,
  context: string,
): RateLimitDecision {
  if (
    !isObjectLike(decision) ||
    typeof decision.allowed !== "boolean" ||
    !Number.isFinite(decision.remaining) ||
    !Number.isFinite(decision.retryAfterMs) ||
    (decision.resetAt !== null && !Number.isFinite(decision.resetAt))
  ) {
    throw new Error(
      `${context} rateLimit store must return a decision with boolean allowed, finite remaining and retryAfterMs, and resetAt as a finite timestamp or null`,
    );
  }
  return decision;
}

export function rateLimitedResponse(decision: RateLimitDecision): Response {
  const retryAfterSeconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
  return Response.json(
    { error: "rate_limited" },
    {
      headers: {
        [DECLARED_ERROR_HEADER]: "1",
        "retry-after": String(retryAfterSeconds),
      },
      status: 429,
    },
  );
}

export interface RateLimitCheck {
  prepared: PreparedRateLimit | null;
  response: Response | null;
}

async function checkRateLimit(args: {
  context: string;
  ctx: unknown;
  input: EndpointInput;
  rateLimit: RuntimeRateLimit | undefined;
  request: Request;
  resolved: readonly unknown[];
}): Promise<RateLimitCheck> {
  if (args.rateLimit === undefined) {
    return { prepared: null, response: null };
  }
  const prepared = await prepareRateLimit({ ...args, rateLimit: args.rateLimit }),
    windowOptions = {
      limit: args.rateLimit.limit,
      now: Date.now(),
      windowMs: args.rateLimit.windowMs,
    },
    decision = assertRateLimitDecision(
      args.rateLimit.count === "requests"
        ? await prepared.store.consume(prepared.key, windowOptions)
        : await prepared.store.peek(prepared.key, windowOptions),
      args.context,
    );
  return { prepared, response: decision.allowed ? null : rateLimitedResponse(decision) };
}

async function settleRateLimit(args: {
  prepared: PreparedRateLimit | null;
  rateLimit: RuntimeRateLimit | undefined;
  response: Response;
  successStatus: number;
}): Promise<void> {
  if (args.prepared === null || args.rateLimit?.count !== "failures") {
    return;
  }
  if (args.response.headers.get(DECLARED_ERROR_HEADER) === "1") {
    await args.prepared.store.record(args.prepared.key, {
      now: Date.now(),
      windowMs: args.rateLimit.windowMs,
    });
  } else if (args.rateLimit.resetOnSuccess && args.response.status === args.successStatus) {
    await args.prepared.store.reset(args.prepared.key);
  }
}

export async function invokeWithRateLimit(args: {
  context: string;
  ctx: unknown;
  input: EndpointInput;
  invoke(): Promise<Response>;
  rateLimit: RuntimeRateLimit | undefined;
  request: Request;
  resolved: readonly unknown[];
  successStatus: number;
}): Promise<Response> {
  const gate = await checkRateLimit(args);
  if (gate.response !== null) {
    return gate.response;
  }
  const response = await args.invoke();
  await settleRateLimit({
    prepared: gate.prepared,
    rateLimit: args.rateLimit,
    response,
    successStatus: args.successStatus,
  });
  return response;
}

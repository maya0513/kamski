import { DECLARED_ERROR_HEADER } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import {
  clientIpRateLimitKey,
  registerGuardedStore,
  requestClientIp,
} from "@kamski-js/core/internal";
import type { RateLimitDecision, RateLimitStore } from "@kamski-js/stores";
import type { EndpointInput } from "./endpoint.ts";
import {
  isObjectLike,
  isRateLimitStore,
  type RateLimitKeyInfo,
  type RuntimeRateLimit,
} from "./rate-limit-declaration.ts";

export {
  assertRateLimitDeclarations,
  isRateLimitStore,
  type RateLimitDeclaration,
  type RateLimitKey,
  type RateLimitKeyInfo,
  type RateLimitMissingIp,
  type RuntimeRateLimit,
} from "./rate-limit-declaration.ts";

const encoder = new TextEncoder();

const rateLimitedSchema = v.object({ error: v.literal("rate_limited") });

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

const MAX_KEY_LENGTH = 512;
const SHARED_MISSING_IP_KEY = "shared";

export type PreparedRateLimit =
  | { kind: "missing-ip"; rateLimit: RuntimeRateLimit }
  | { key: string; kind: "ready"; rateLimit: RuntimeRateLimit; store: RateLimitStore };

async function sessionKeyPart(resolved: readonly unknown[], sessionIndex: number): Promise<string> {
  const session = resolved[sessionIndex];
  if (!isObjectLike(session) || typeof session.id !== "string" || session.id.length === 0) {
    throw new Error('rateLimits key "session" resolved without a session id');
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(session.id));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function rawKeyFor(args: {
  context: string;
  ctx: unknown;
  input: EndpointInput;
  rateLimit: RuntimeRateLimit;
  request: Request;
  resolved: readonly unknown[];
}): Promise<string | null> {
  const { rateLimit } = args,
    clientIp = requestClientIp(args.request);
  if (rateLimit.keyKind === "ip") {
    if (clientIp === undefined) {
      return rateLimit.onMissingIp === "shared" ? SHARED_MISSING_IP_KEY : null;
    }
    return clientIpRateLimitKey(clientIp);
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
      `${args.context} rateLimits[${rateLimit.index}] key function returned a value outside a non-empty string within the key length bound`,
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
  const rawKey = await rawKeyFor(args);
  if (rawKey === null) {
    return { kind: "missing-ip", rateLimit: args.rateLimit };
  }
  const store =
    typeof args.rateLimit.store === "function"
      ? (args.rateLimit.store as (ctx: unknown) => unknown)(args.ctx)
      : args.rateLimit.store;
  if (!isRateLimitStore(store)) {
    throw new Error(
      `${args.context} rateLimits[${args.rateLimit.index}] store must resolve to a rate limit store with consume, peek, record, and reset methods, declaring scope "process", "host", or "shared" naming how widely its state is shared`,
    );
  }
  registerGuardedStore(
    "rate limit store",
    `${args.context} rateLimits[${args.rateLimit.index}]`,
    store.scope,
  );
  return {
    key: `${args.context}\u0000${args.rateLimit.index}\u0000${args.rateLimit.keyKind}\u0000${rawKey}`,
    kind: "ready",
    rateLimit: args.rateLimit,
    store,
  };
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
      `${context} rateLimits store must return a decision with boolean allowed, finite remaining and retryAfterMs, and resetAt as a finite timestamp or null`,
    );
  }
  return decision;
}

function rateLimitedResponse(retryAfterMs: number): Response {
  const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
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

async function checkOneRateLimit(
  entry: PreparedRateLimit,
  context: string,
): Promise<number | null> {
  const { rateLimit } = entry;
  if (entry.kind === "missing-ip") {
    return rateLimit.windowMs;
  }
  const windowOptions = {
      limit: rateLimit.limit,
      now: Date.now(),
      windowMs: rateLimit.windowMs,
    },
    decision = assertRateLimitDecision(
      rateLimit.count === "requests"
        ? await entry.store.consume(entry.key, windowOptions)
        : await entry.store.peek(entry.key, windowOptions),
      context,
    );
  return decision.allowed ? null : decision.retryAfterMs;
}

async function checkRateLimits(args: {
  context: string;
  ctx: unknown;
  input: EndpointInput;
  rateLimits: readonly RuntimeRateLimit[] | undefined;
  request: Request;
  resolved: readonly unknown[];
}): Promise<{ prepared: readonly PreparedRateLimit[]; response: Response | null }> {
  if (args.rateLimits === undefined) {
    return { prepared: [], response: null };
  }
  const prepared: PreparedRateLimit[] = [];
  for (const rateLimit of args.rateLimits) {
    prepared.push(await prepareRateLimit({ ...args, rateLimit }));
  }
  let retryAfterMs: number | null = null;
  for (const entry of prepared) {
    const denied = await checkOneRateLimit(entry, args.context);
    if (denied !== null) {
      retryAfterMs = Math.max(retryAfterMs ?? 0, denied);
    }
  }
  return {
    prepared,
    response: retryAfterMs === null ? null : rateLimitedResponse(retryAfterMs),
  };
}

async function settleOneRateLimit(args: {
  declaredFailure: boolean;
  entry: PreparedRateLimit;
  response: Response;
  successStatus: number;
}): Promise<void> {
  const { entry } = args;
  if (entry.kind !== "ready" || entry.rateLimit.count !== "failures") {
    return;
  }
  if (args.declaredFailure) {
    await entry.store.record(entry.key, {
      now: Date.now(),
      windowMs: entry.rateLimit.windowMs,
    });
  } else if (entry.rateLimit.resetOnSuccess && args.response.status === args.successStatus) {
    await entry.store.reset(entry.key);
  }
}

async function settleRateLimits(args: {
  prepared: readonly PreparedRateLimit[];
  response: Response;
  successStatus: number;
}): Promise<void> {
  const declaredFailure = args.response.headers.get(DECLARED_ERROR_HEADER) === "1";
  for (const entry of args.prepared) {
    await settleOneRateLimit({ ...args, declaredFailure, entry });
  }
}

export async function invokeWithRateLimits(args: {
  context: string;
  ctx: unknown;
  input: EndpointInput;
  invoke(): Promise<Response>;
  rateLimits: readonly RuntimeRateLimit[] | undefined;
  request: Request;
  resolved: readonly unknown[];
  successStatus: number;
}): Promise<Response> {
  const gate = await checkRateLimits(args);
  if (gate.response !== null) {
    return gate.response;
  }
  const response = await args.invoke();
  await settleRateLimits({
    prepared: gate.prepared,
    response,
    successStatus: args.successStatus,
  });
  return response;
}

import {
  clientIpRateLimitKey,
  registerGuardedStore,
  requestClientIp,
} from "@kamski-js/core/internal";
import type { RateLimitDecision, RateLimitStore } from "@kamski-js/stores";
import { json } from "./json.ts";
import type { ResolvedInput } from "./endpoint-options.ts";
import { isRateLimitStore, type RuntimeRateLimit } from "./rate-limit-declaration.ts";

export {
  assertRateLimitDeclarations,
  isRateLimitStore,
  type RuntimeRateLimit,
} from "./rate-limit-declaration.ts";

export type PreparedRateLimit =
  | { kind: "missing-ip"; rateLimit: RuntimeRateLimit }
  | { key: string; kind: "ready"; rateLimit: RuntimeRateLimit; store: RateLimitStore };

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sessionIdOf(resolved: readonly unknown[], sessionIndex: number): string | undefined {
  const value = resolved[sessionIndex];
  if (typeof value === "object" && value !== null) {
    const id: unknown = Reflect.get(value, "id");
    if (typeof id === "string" && id !== "") {
      return id;
    }
  }
  return undefined;
}

export async function prepareRateLimit(args: {
  context: string;
  ctx: unknown;
  input: ResolvedInput;
  rateLimit: RuntimeRateLimit;
  request: Request;
  resolved: readonly unknown[];
}): Promise<PreparedRateLimit> {
  const { context, ctx, input, rateLimit, request, resolved } = args;
  const store =
    typeof rateLimit.store === "function"
      ? (rateLimit.store as (ctx: unknown) => unknown)(ctx)
      : rateLimit.store;
  if (!isRateLimitStore(store)) {
    throw new Error(
      `${context} rateLimits[${rateLimit.index}] store must resolve to a rate limit store with consume, peek, record, and reset methods`,
    );
  }
  registerGuardedStore(
    "rate limit store",
    `${context} rateLimits[${rateLimit.index}]`,
    store.scope,
  );
  const prefix = `${context}\0${rateLimit.index}\0`;
  if (rateLimit.key === "ip") {
    const clientIp = requestClientIp(request);
    if (clientIp === undefined) {
      if (rateLimit.onMissingIp === "shared") {
        return { key: `${prefix}ip\0shared`, kind: "ready", rateLimit, store };
      }
      return { kind: "missing-ip", rateLimit };
    }
    return {
      key: `${prefix}ip\0${clientIpRateLimitKey(clientIp)}`,
      kind: "ready",
      rateLimit,
      store,
    };
  }
  if (rateLimit.key === "session") {
    const sessionId = sessionIdOf(resolved, rateLimit.sessionIndex);
    if (sessionId === undefined) {
      throw new Error(`${context} rateLimits key "session" resolved without a session id`);
    }
    return {
      key: `${prefix}session\0${await sha256Hex(sessionId)}`,
      kind: "ready",
      rateLimit,
      store,
    };
  }
  const clientIp = requestClientIp(request);
  const sessionId =
    rateLimit.sessionIndex >= 0 ? sessionIdOf(resolved, rateLimit.sessionIndex) : undefined;
  const keyValue: unknown = await rateLimit.key(input, ctx as never, {
    clientIp,
    principal: sessionId,
    sessionId,
  });
  if (typeof keyValue !== "string" || keyValue === "" || keyValue.length > 512) {
    throw new Error(
      `${context} rateLimits[${rateLimit.index}] key function returned a value outside a non-empty string of at most 512 characters`,
    );
  }
  return { key: `${prefix}custom\0${keyValue}`, kind: "ready", rateLimit, store };
}

export function assertRateLimitDecision(
  decision: RateLimitDecision,
  context: string,
): RateLimitDecision {
  const candidate: unknown = decision;
  const valid =
    typeof candidate === "object" &&
    candidate !== null &&
    typeof Reflect.get(candidate, "allowed") === "boolean" &&
    Number.isFinite(Reflect.get(candidate, "remaining")) &&
    Number.isFinite(Reflect.get(candidate, "retryAfterMs")) &&
    (Reflect.get(candidate, "resetAt") === null ||
      Number.isFinite(Reflect.get(candidate, "resetAt")));
  if (!valid) {
    throw new Error(
      `${context} rateLimits store must return a decision with boolean allowed, finite remaining and retryAfterMs, and a resetAt that is null or finite`,
    );
  }
  return decision;
}

export interface RateLimitGateResult {
  denial: Response | null;
  prepared: PreparedRateLimit[];
}

export async function rateLimitGate(args: {
  context: string;
  ctx: unknown;
  input: ResolvedInput;
  now: number;
  rateLimits: readonly RuntimeRateLimit[];
  request: Request;
  resolved: readonly unknown[];
}): Promise<RateLimitGateResult> {
  const prepared: PreparedRateLimit[] = [];
  for (const rateLimit of args.rateLimits) {
    prepared.push(
      await prepareRateLimit({
        context: args.context,
        ctx: args.ctx,
        input: args.input,
        rateLimit,
        request: args.request,
        resolved: args.resolved,
      }),
    );
  }
  let retryAfterMs: number | null = null;
  for (const entry of prepared) {
    if (entry.kind === "missing-ip") {
      retryAfterMs = Math.max(retryAfterMs ?? 0, entry.rateLimit.windowMs);
      continue;
    }
    const options = {
      limit: entry.rateLimit.limit,
      now: args.now,
      windowMs: entry.rateLimit.windowMs,
    };
    const decision = assertRateLimitDecision(
      entry.rateLimit.count === "failures"
        ? await entry.store.peek(entry.key, options)
        : await entry.store.consume(entry.key, options),
      args.context,
    );
    if (!decision.allowed) {
      retryAfterMs = Math.max(retryAfterMs ?? 0, decision.retryAfterMs);
    }
  }
  if (retryAfterMs === null) {
    return { denial: null, prepared };
  }
  const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  const denial = json(429, { error: "rate_limited" });
  denial.headers.set("retry-after", String(retryAfterSeconds));
  denial.headers.set("x-kamski-declared-error", "1");
  return { denial, prepared };
}

export async function settleRateLimits(args: {
  now: number;
  prepared: readonly PreparedRateLimit[];
  response: Response;
  successStatus: number;
}): Promise<void> {
  const declaredError =
    args.response.headers.get("x-kamski-declared-error") === "1" && args.response.status >= 400;
  for (const entry of args.prepared) {
    if (entry.kind !== "ready" || entry.rateLimit.count !== "failures") {
      continue;
    }
    if (declaredError) {
      await entry.store.record(entry.key, { now: args.now, windowMs: entry.rateLimit.windowMs });
    } else if (entry.rateLimit.resetOnSuccess && args.response.status === args.successStatus) {
      await entry.store.reset(entry.key);
    }
  }
}

export async function invokeWithRateLimits(args: {
  context: string;
  ctx: unknown;
  input: ResolvedInput;
  invoke: () => Promise<Response>;
  rateLimits: readonly RuntimeRateLimit[];
  request: Request;
  resolved: readonly unknown[];
  successStatus: number;
}): Promise<Response> {
  const now = Date.now();
  const gate = await rateLimitGate({
    context: args.context,
    ctx: args.ctx,
    input: args.input,
    now,
    rateLimits: args.rateLimits,
    request: args.request,
    resolved: args.resolved,
  });
  if (gate.denial !== null) {
    return gate.denial;
  }
  const response = await args.invoke();
  await settleRateLimits({
    now: Date.now(),
    prepared: gate.prepared,
    response,
    successStatus: args.successStatus,
  });
  return response;
}

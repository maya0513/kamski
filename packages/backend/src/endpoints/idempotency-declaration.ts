import { isRawOutput, type EndpointIdempotencyStore } from "@kamski-js/core";
import { isEndpointIdempotencyStore, registerGuardedStore } from "@kamski-js/core/internal";
import type { InputOf, InputSpec } from "./endpoint.ts";
import type { DeclaredResponses, Requirement, ResolvedValues } from "./requirements.ts";
import { v } from "@kamski-js/validation";
import type { RateLimitedErrors } from "./rate-limit.ts";

export interface IdempotencyDeclaration<
  S extends InputSpec,
  Ctx,
  R extends readonly Requirement<unknown, never>[],
> {
  maxStoredResponseBytes: number;
  principal(
    input: InputOf<S>,
    ctx: Readonly<Ctx>,
    resolved: ResolvedValues<R>,
  ): Promise<string> | string;
  retainCompletedMs: number;
  retainPendingMs: number;
  store: EndpointIdempotencyStore | ((ctx: Readonly<Ctx>) => EndpointIdempotencyStore);
}

export interface RuntimeIdempotency {
  maxStoredResponseBytes: number;
  principal: unknown;
  retainCompletedMs: number;
  retainPendingMs: number;
  store: unknown;
}

const keyRequiredSchema = v.object({
  error: v.union([v.literal("idempotency_key_required"), v.literal("idempotency_key_invalid")]),
});
const inProgressSchema = v.object({ error: v.literal("idempotency_in_progress") });
const keyReusedSchema = v.object({ error: v.literal("idempotency_key_reused") });

export interface IdempotencyErrors {
  400: { description: string; schema: typeof keyRequiredSchema };
  409: { description: string; schema: typeof inProgressSchema };
  422: { description: string; schema: typeof keyReusedSchema };
}

type MergeDeclaredErrors<Err, Extra> = {
  [K in keyof Err | keyof Extra]: K extends keyof Err
    ? K extends keyof Extra
      ? Err[K] | Extra[K]
      : Err[K]
    : K extends keyof Extra
      ? Extra[K]
      : never;
};

export type WithIdempotencyErrors<Err, Idem> = Idem extends { principal: unknown }
  ? MergeDeclaredErrors<Err, IdempotencyErrors>
  : Err;

export type WithRateLimitErrors<Err> = {
  [K in keyof Err | 429]: K extends 429 ? RateLimitedErrors[429] : Err[K & keyof Err];
};

const IDEMPOTENCY_ERRORS: IdempotencyErrors = {
  400: {
    description:
      "The Idempotency-Key header is missing or invalid: send one key per logical operation, as a non-empty string of at most 512 visible ASCII characters.",
    schema: keyRequiredSchema,
  },
  409: {
    description:
      "A request with the same Idempotency-Key for the same principal is still in progress: retry the same request with the same key after a wait.",
    schema: inProgressSchema,
  },
  422: {
    description:
      "The Idempotency-Key was already used with a different payload for the same principal: use a new key for a new logical operation.",
    schema: keyReusedSchema,
  },
};

const STATUS_DESCRIPTIONS: Record<number, string> = {
  400: "Bad request",
  409: "Conflict",
  422: "Unprocessable content",
};

const DECLARATION_KEYS = new Set([
  "maxStoredResponseBytes",
  "principal",
  "retainCompletedMs",
  "retainPendingMs",
  "store",
]);

const MAX_RETENTION_MS = 2_592_000_000;
const MAX_STORED_RESPONSE_BYTES = 1_000_000;

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function assertRetentionField(args: {
  context: string;
  field: "retainCompletedMs" | "retainPendingMs";
  minimum: number;
  value: Record<string, unknown>;
}): number {
  const { context, field, minimum } = args,
    declared = args.value[field];
  if (typeof declared !== "number") {
    throw new TypeError(
      `${context} declares idempotency.${field} ${String(declared)}: the retention is an integer number of milliseconds from ${minimum} to ${MAX_RETENTION_MS}`,
    );
  }
  if (!Number.isInteger(declared) || declared < minimum || declared > MAX_RETENTION_MS) {
    throw new Error(
      `${context} declares idempotency.${field} ${String(declared)}: the retention is an integer number of milliseconds from ${minimum} to ${MAX_RETENTION_MS}`,
    );
  }
  return declared;
}

function assertMaxStoredResponseBytes(value: Record<string, unknown>, context: string): number {
  const declared = value.maxStoredResponseBytes;
  if (typeof declared !== "number") {
    throw new TypeError(
      `${context} declares idempotency.maxStoredResponseBytes ${String(declared)}: the cap is an integer number of bytes from 1 to ${MAX_STORED_RESPONSE_BYTES}`,
    );
  }
  if (!Number.isInteger(declared) || declared < 1 || declared > MAX_STORED_RESPONSE_BYTES) {
    throw new Error(
      `${context} declares idempotency.maxStoredResponseBytes ${String(declared)}: the cap is an integer number of bytes from 1 to ${MAX_STORED_RESPONSE_BYTES}`,
    );
  }
  return declared;
}

export function assertIdempotencyDeclaration(
  value: unknown,
  context: string,
): RuntimeIdempotency | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isObjectLike(value)) {
    throw new TypeError(
      `${context} declares idempotency as a non-object: declare { store, principal, retainPendingMs, retainCompletedMs, maxStoredResponseBytes }`,
    );
  }
  for (const key of Object.keys(value)) {
    if (!DECLARATION_KEYS.has(key)) {
      throw new Error(
        `${context} declares idempotency with an unknown field "${key}": known fields are ${[...DECLARATION_KEYS].join(", ")}`,
      );
    }
  }
  const retainPendingMs = assertRetentionField({
      context,
      field: "retainPendingMs",
      minimum: 1,
      value,
    }),
    retainCompletedMs = assertRetentionField({
      context,
      field: "retainCompletedMs",
      minimum: 0,
      value,
    }),
    maxStoredResponseBytes = assertMaxStoredResponseBytes(value, context),
    { principal, store } = value;
  if (typeof principal !== "function") {
    throw new TypeError(
      `${context} declares idempotency.principal outside a function: declare principal as a function returning the authenticated principal identity the key is scoped to, such as the session user id from the resolved requirements`,
    );
  }
  if (typeof store !== "function" && !isEndpointIdempotencyStore(store)) {
    throw new TypeError(
      `${context} declares idempotency.store outside an endpoint idempotency store declaring scope "process", "host", or "shared" and a function returning one from ctx`,
    );
  }
  if (typeof store !== "function") {
    registerGuardedStore("endpoint idempotency store", `${context} idempotency`, store.scope);
  }
  return Object.freeze({
    maxStoredResponseBytes,
    principal,
    retainCompletedMs,
    retainPendingMs,
    store,
  });
}

function mergedErrorEntry(args: {
  context: string;
  declared: DeclaredResponses[number] | undefined;
  idempotency: IdempotencyErrors[400 | 409 | 422];
  status: number;
}): DeclaredResponses[number] {
  const { context, declared, idempotency, status } = args;
  if (declared === undefined) {
    return idempotency;
  }
  const unwrapped = "schema" in declared ? declared.schema : declared;
  if (isRawOutput(unwrapped)) {
    throw new Error(
      `${context} declares both idempotency and a raw ${status} error response: the idempotency ${status} response is JSON, so declare the ${status} error as a JSON schema or move it to another status`,
    );
  }
  const schema = v.union([unwrapped, idempotency.schema]),
    declaredDescription = "schema" in declared ? declared.description : STATUS_DESCRIPTIONS[status],
    description = `${declaredDescription}; ${idempotency.description}`;
  return "schema" in declared && declared.headers !== undefined
    ? { description, headers: declared.headers, schema }
    : { description, schema };
}

export function mergeIdempotencyErrors(
  declaredErrors: DeclaredResponses | undefined,
  context: string,
): DeclaredResponses {
  const merged: Record<number, DeclaredResponses[number]> = { ...declaredErrors };
  for (const status of [400, 409, 422] as const) {
    merged[status] = mergedErrorEntry({
      context,
      declared: declaredErrors?.[status],
      idempotency: IDEMPOTENCY_ERRORS[status],
      status,
    });
  }
  return merged;
}

import {
  isCsvOutput,
  isMultipartBody,
  isNoContentOutput,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
  parsePath,
  type Segment,
} from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import { isSchema, type EndpointAccess } from "./endpoint.ts";
import type {
  CacheInvalidationDeclaration,
  EndpointOptions,
  EndpointTransport,
  FormResponseDeclaration,
  IdempotencyDeclaration,
  InputSpec,
  Method,
  NormalizedCorsDeclaration,
  NormalizedDeclaredResponse,
  NormalizedResponseHeaders,
  Requirement,
  WebhookDeclaration,
} from "./endpoint-options.ts";
import {
  assertDeclaredResponses,
  assertParamsDeclaration,
  assertRequirementDependencies,
  assertRequirementOpenApi,
} from "./declaration-checks.ts";
import {
  assertHeadersDeclaration,
  assertResponseHeadersDeclaration,
  assertSocketResponseHeadersDeclaration,
} from "./declaration-checks-headers.ts";
import {
  assertNoCoerce,
  assertNoFile,
  describedSchema,
  isRecordValue,
} from "./declaration-checks-schema.ts";
import { assertIdempotencyDeclaration, mergeIdempotencyErrors } from "./idempotency-declaration.ts";
import { assertRateLimitDeclarations, type RuntimeRateLimit } from "./rate-limit-declaration.ts";
import { assertWebhookDeclaration } from "./webhook-declaration.ts";
import { assertOutputSchema, assertStatus } from "./endpoint-declaration-output.ts";
import {
  assertIdempotencyPlacement,
  assertWebhookPlacement,
  declaredCorsOf,
} from "./endpoint-placement.ts";
import { assertTransportDeclaration } from "./transport-declaration.ts";
import { assertCacheInvalidationDeclaration } from "./cache-invalidation.ts";

export type RawEndpointOptions = Omit<EndpointOptions, "errors" | "status"> & {
  errors?: Record<number, unknown> | undefined;
  status?: number | undefined;
} & Record<string, unknown>;

const METHODS = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"];
const OPTION_FIELDS = [
  "auth",
  "cors",
  "errors",
  "formResponse",
  "idempotency",
  "input",
  "invalidates",
  "method",
  "output",
  "path",
  "rateLimits",
  "responseHeaders",
  "status",
  "transport",
  "webhook",
];

export interface DeclarationHead {
  access: EndpointAccess;
  context: string;
  input: InputSpec;
  method: Method;
  options: RawEndpointOptions;
  path: string;
  segments: Segment[];
}

export function assertDeclaration(options: unknown): DeclarationHead {
  if (!isRecordValue(options)) {
    throw new TypeError("endpoint options must be an object");
  }
  const raw = options as RawEndpointOptions;
  if (typeof raw.method !== "string" || !METHODS.includes(raw.method)) {
    const received = typeof raw.method === "string" ? `"${raw.method}"` : typeof raw.method;
    throw new Error(`endpoint method must be one of ${METHODS.join(", ")}: received ${received}`);
  }
  if (typeof raw.path !== "string") {
    throw new TypeError('endpoint path must be a string starting with "/"');
  }
  const context = `endpoint ${raw.method} ${raw.path}`;
  if ("rateLimit" in raw) {
    throw new Error(
      `${context} declares rateLimit: declare rateLimits as an array of limits instead`,
    );
  }
  for (const key of Object.keys(raw)) {
    if (!OPTION_FIELDS.includes(key)) {
      throw new Error(
        `${context} declares an unknown field "${key}": known fields are ${OPTION_FIELDS.join(", ")}`,
      );
    }
  }
  const segments = parseEndpointPath(raw.path);
  const access = assertAccess(raw, context);
  const input = assertInput(raw, segments, context);
  return { access, context, input, method: raw.method, options: raw, path: raw.path, segments };
}

function parseEndpointPath(path: string): Segment[] {
  return parsePath(path);
}

function assertAccess(options: RawEndpointOptions, context: string): EndpointAccess {
  if (options.auth === "public") {
    return { kind: "public" };
  }
  const auth: unknown = options.auth;
  if (
    isRecordValue(auth) &&
    Array.isArray(auth.requires) &&
    auth.requires.every(
      (requirement) =>
        isRecordValue(requirement) &&
        typeof requirement.name === "string" &&
        typeof requirement.resolve === "function",
    )
  ) {
    for (const key of Object.keys(auth)) {
      if (key !== "requires") {
        throw new Error(
          `${context} declares auth with the unknown field "${key}": known fields are requires`,
        );
      }
    }
    const requires = auth.requires as Requirement<unknown, never>[];
    if (requires.length === 0) {
      throw new Error(
        `${context} declares auth with an empty requires list: declare auth: "public" or list at least one requirement`,
      );
    }
    assertRequirementDependencies(requires, context);
    if (
      ["DELETE", "PATCH", "POST", "PUT"].includes(options.method) &&
      requires.some((requirement) => requirement.kamskiKind === "session") &&
      !requires.some((requirement) => requirement.kamskiKind === "csrf")
    ) {
      throw new Error(
        `${context} declares a session requirement on a state-changing method without a CSRF requirement: declare the CSRF requirement beside the session requirement`,
      );
    }
    for (const requirement of requires) {
      assertRequirementOpenApi(requirement, context);
    }
    return { kind: "required", requires: Object.freeze([...requires]) };
  }
  throw new Error(
    `${context} must declare auth: declare auth: "public" or auth: { requires: [...] }`,
  );
}

function assertInput(options: RawEndpointOptions, segments: Segment[], context: string): InputSpec {
  const input: unknown = options.input ?? {};
  if (!isRecordValue(input)) {
    throw new TypeError(`${context} declares input outside an object`);
  }
  for (const key of Object.keys(input)) {
    if (!["body", "headers", "params", "query"].includes(key)) {
      throw new Error(
        `${context} declares input with the unknown field "${key}": known fields are body, headers, params, query`,
      );
    }
  }
  const spec = input as InputSpec;
  for (const position of ["params", "query", "headers"] as const) {
    const schema = spec[position];
    if (schema === undefined) {
      continue;
    }
    if (!isSchema(schema)) {
      throw new TypeError(`${context} declares input.${position} outside a schema`);
    }
    if (position === "headers") {
      assertHeadersDeclaration(schema, context);
    } else {
      describedSchema(schema, context, position);
    }
    assertNoFile(schema.description as never, context, position);
  }
  assertParamsDeclaration(segments, spec.params, context);
  assertBodyDeclaration(options, spec, context);
  return spec;
}

function assertBodyDeclaration(
  options: RawEndpointOptions,
  spec: InputSpec,
  context: string,
): void {
  const { body } = spec;
  if (body === undefined) {
    return;
  }
  if (isMultipartBody(body)) {
    if (!isSchema(body.schema)) {
      throw new TypeError(`${context} declares a multipart body outside a schema`);
    }
    return;
  }
  if (!isSchema(body)) {
    throw new TypeError(`${context} declares input.body outside a schema`);
  }
  const description = describedSchema(body, context, "JSON body");
  const webhook = options.webhook as { contentType?: unknown } | undefined;
  const formWebhook =
    typeof webhook?.contentType === "string" &&
    webhook.contentType.trim().toLowerCase() === "application/x-www-form-urlencoded";
  const formTransport = Array.isArray(options.transport) && options.transport.includes("form");
  if (!formWebhook && !formTransport) {
    assertNoCoerce(description, context, "a JSON body");
  }
  assertNoFile(description, context, "body");
}

export interface OutputDeclarationResult {
  cors: NormalizedCorsDeclaration | undefined;
  errors: Record<number, NormalizedDeclaredResponse>;
  formResponse: FormResponseDeclaration | undefined;
  idempotency: IdempotencyDeclaration | undefined;
  invalidates: CacheInvalidationDeclaration;
  rateLimits: RuntimeRateLimit[] | undefined;
  responseHeaders: NormalizedResponseHeaders;
  status: number;
  transport: readonly EndpointTransport[];
  webhook: WebhookDeclaration | undefined;
}

export function assertOutputAndResponses(
  options: RawEndpointOptions,
  context: string,
  segments: readonly Segment[],
): OutputDeclarationResult {
  const output: unknown = options.output;
  if (!isOutputDeclaration(output)) {
    throw new Error(`${context} must declare an output schema`);
  }
  if (isSocketOutput(output) && options.input?.body !== undefined) {
    throw new Error(`${context} declares a body input beside a socket output`);
  }
  const webhook = assertWebhookDeclaration(options.webhook, context);
  const idempotency = assertIdempotencyDeclaration(options.idempotency, context);
  const rateLimits = assertRateLimitDeclarations(options.rateLimits, context);
  assertRateLimitPlacement(options, rateLimits, context);
  if (idempotency !== undefined) {
    assertIdempotencyPlacement(options, context);
  }
  const status = assertStatus(options, context);
  assertOutputSchema(options, context);
  const rawErrors =
    idempotency === undefined
      ? options.errors
      : (mergeIdempotencyErrors(options.errors ?? {}, context) as RawEndpointOptions["errors"]);
  const errors = assertDeclaredResponses(rawErrors as never, "error responses", context);
  if (rateLimits !== undefined && options.errors?.[429] === undefined) {
    errors[429] = {
      description: "Too many requests.",
      schema: v.object({ error: v.literal("rate_limited") }),
    };
  }
  if (rateLimits !== undefined && options.errors?.[429] !== undefined) {
    throw new Error(
      `${context} declares both rateLimits and a 429 error response: the rate limit declaration owns the 429 response`,
    );
  }
  const responseHeaders = isSocketOutput(output)
    ? assertSocketResponseHeadersDeclaration(options.responseHeaders, context)
    : assertResponseHeadersDeclaration(options.responseHeaders, "responseHeaders", context);
  assertWebhookPlacement({ context, declaredIdempotency: idempotency, options, webhook });
  const cors = declaredCorsOf({
    context,
    declaredIdempotency: idempotency,
    declaredRateLimits: rateLimits,
    declaredWebhook: webhook,
    options,
  });
  const invalidates = assertCacheInvalidationDeclaration({
    context,
    declared: options.invalidates,
    method: options.method,
    output,
  });
  const { formResponse, transport } = assertTransportDeclaration({
    context,
    declaredIdempotency: idempotency,
    declaredWebhook: webhook,
    options,
    segments,
  });
  return {
    cors,
    errors,
    formResponse,
    idempotency,
    invalidates,
    rateLimits,
    responseHeaders,
    status,
    transport,
    webhook,
  };
}

function isOutputDeclaration(output: unknown): boolean {
  return (
    isSchema(output) ||
    isNoContentOutput(output) ||
    isRawOutput(output) ||
    isCsvOutput(output) ||
    isSseOutput(output) ||
    isSocketOutput(output)
  );
}

function assertRateLimitPlacement(
  options: RawEndpointOptions,
  rateLimits: RuntimeRateLimit[] | undefined,
  context: string,
): void {
  if (rateLimits === undefined) {
    return;
  }
  if (isSseOutput(options.output)) {
    throw new Error(
      `${context} declares rateLimits beside sse events: a stream cannot answer a rate limit denial after it opens`,
    );
  }
  const requires: readonly Requirement<unknown, never>[] =
    options.auth === "public" ? [] : (options.auth?.requires ?? []);
  const sessionIndex = requires.findIndex((requirement) => requirement.kamskiKind === "session");
  for (const rateLimit of rateLimits) {
    if (rateLimit.key === "session") {
      if (sessionIndex === -1) {
        throw new Error(
          `${context} declares rateLimits[${rateLimit.index}] key "session" without a session requirement`,
        );
      }
      rateLimit.sessionIndex = sessionIndex;
    } else if (sessionIndex !== -1) {
      rateLimit.sessionIndex = sessionIndex;
    }
  }
}

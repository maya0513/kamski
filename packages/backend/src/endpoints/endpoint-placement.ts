import {
  isCsvOutput,
  isMultipartBody,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
} from "@kamski-js/core";
import type {
  EndpointOptions,
  IdempotencyDeclaration,
  NormalizedCorsDeclaration,
  Requirement,
  WebhookDeclaration,
} from "./endpoint-options.ts";
import { assertCorsDeclaration } from "./cors-declaration.ts";
import {
  CORS_SAFELISTED_RESPONSE_HEADERS,
  headerFieldNames,
  normalizedResponseHeaders,
} from "./declaration-checks-headers.ts";
import { assertDeclaredResponses } from "./declaration-checks.ts";
import type { RuntimeRateLimit } from "./rate-limit-declaration.ts";

type RawOptions = Omit<EndpointOptions, "errors" | "status"> & {
  errors?: Record<number, unknown> | undefined;
  status?: number | undefined;
} & Record<string, unknown>;

function outputKindName(output: unknown): string | null {
  if (isCsvOutput(output)) {
    return "csv";
  }
  if (isRawOutput(output)) {
    return "raw";
  }
  if (isSseOutput(output)) {
    return "sse";
  }
  if (isSocketOutput(output)) {
    return "socket";
  }
  return null;
}

export function assertIdempotencyPlacement(options: RawOptions, context: string): void {
  const kind = outputKindName(options.output);
  if (kind !== null) {
    throw new Error(
      `${context} declares idempotency beside a ${kind} output: a stored response cannot replay a ${kind} output`,
    );
  }
  if (options.method === "GET" || options.method === "HEAD" || options.method === "OPTIONS") {
    throw new Error(
      `${context} declares idempotency on a safe method: idempotency belongs to a method that changes state`,
    );
  }
  if (isMultipartBody(options.input?.body)) {
    throw new Error(
      `${context} declares idempotency beside a multipart body: file uploads cannot be fingerprinted for replay`,
    );
  }
  const headerNames = headerFieldNames(options.input?.headers).map((name) => name.toLowerCase());
  if (headerNames.includes("idempotency-key")) {
    throw new Error(
      `${context} declares idempotency and also declares the idempotency-key header in input.headers: the framework owns that header beside the declaration`,
    );
  }
  const responseNames = Object.keys(options.responseHeaders ?? {}).map((name) =>
    name.toLowerCase(),
  );
  if (responseNames.includes("idempotency-replayed")) {
    throw new Error(
      `${context} declares idempotency and also declares the idempotency-replayed response header: the framework owns that header beside the declaration`,
    );
  }
}

export function assertWebhookPlacement(args: {
  context: string;
  declaredIdempotency: IdempotencyDeclaration | undefined;
  options: RawOptions;
  webhook: WebhookDeclaration | undefined;
}): void {
  const { context, declaredIdempotency, options, webhook } = args;
  if (webhook === undefined) {
    return;
  }
  const kind = outputKindName(options.output);
  if (kind === "sse" || kind === "csv" || kind === "socket") {
    throw new Error(
      `${context} declares webhook beside a ${kind} output: a signed delivery answers with a plain response`,
    );
  }
  if (options.method === "GET" || options.method === "HEAD" || options.method === "OPTIONS") {
    throw new Error(
      `${context} declares webhook on ${options.method}: a signed delivery carries a body, so declare a method that carries one`,
    );
  }
  if (options.auth !== "public") {
    throw new Error(
      `${context} declares webhook beside requirements: the signature is the authentication, so declare auth: "public"`,
    );
  }
  if (options.input?.body === undefined || isMultipartBody(options.input.body)) {
    throw new Error(
      `${context} declares webhook without a payload schema: declare the payload schema in input.body`,
    );
  }
  const headerNames = headerFieldNames(options.input?.headers).map((name) => name.toLowerCase());
  if (headerNames.includes(webhook.signatureHeader)) {
    throw new Error(
      `${context} declares webhook and also declares the ${webhook.signatureHeader} header in input.headers: the webhook declaration owns the signature header`,
    );
  }
  if (declaredIdempotency !== undefined) {
    throw new Error(
      `${context} declares webhook beside idempotency: the provider does not send an Idempotency-Key, so deduplicate on the provider event identity`,
    );
  }
}

export function declaredCorsOf(args: {
  context: string;
  declaredIdempotency: IdempotencyDeclaration | undefined;
  declaredRateLimits: RuntimeRateLimit[] | undefined;
  declaredWebhook: WebhookDeclaration | undefined;
  options: RawOptions;
}): NormalizedCorsDeclaration | undefined {
  const { context, declaredWebhook, options } = args;
  const cors = assertCorsDeclaration(options.cors, context);
  if (cors === undefined) {
    return undefined;
  }
  if (isSocketOutput(options.output)) {
    throw new Error(
      `${context} declares cors beside a socket output: a WebSocket upgrade is not a CORS request`,
    );
  }
  if (options.method === "OPTIONS") {
    throw new Error(
      `${context} declares cors on OPTIONS: the framework answers preflight from the cors declarations of the path`,
    );
  }
  if (declaredWebhook !== undefined) {
    throw new Error(
      `${context} declares cors beside webhook: a signed provider delivery is not a browser request`,
    );
  }
  const requires: readonly Requirement<unknown, never>[] =
    options.auth === "public" ? [] : (options.auth?.requires ?? []);
  if (requires.some((requirement) => requirement.kamskiKind === "csrf")) {
    throw new Error(
      `${context} declares cors beside a CSRF requirement: CSRF verification requires a same-origin request, so cross-origin calls would always fail`,
    );
  }
  if (requires.some((requirement) => requirement.kamskiKind === "session") && !cors.credentials) {
    throw new Error(
      `${context} declares cors beside a session requirement without credentials: true: the browser would send no session cookie cross-origin`,
    );
  }
  assertExposeTargets(args, cors);
  assertRequiredExposed(args, cors);
  return cors;
}

function assertExposeTargets(
  args: {
    context: string;
    declaredIdempotency: IdempotencyDeclaration | undefined;
    declaredRateLimits: RuntimeRateLimit[] | undefined;
    options: RawOptions;
  },
  cors: NormalizedCorsDeclaration,
): void {
  const { context, declaredIdempotency, declaredRateLimits, options } = args;
  const declared = new Set<string>([
    ...Object.keys(normalizedResponseHeaders(options.responseHeaders)),
    "x-request-id",
    "x-content-type-options",
  ]);
  const errors = assertDeclaredResponses(options.errors as never, "error responses", context);
  for (const entry of Object.values(errors)) {
    for (const name of Object.keys(entry.headers ?? {})) {
      declared.add(name);
    }
  }
  if (declaredRateLimits !== undefined) {
    declared.add("retry-after");
  }
  if (declaredIdempotency !== undefined) {
    declared.add("idempotency-replayed");
  }
  for (const header of cors.exposeHeaders) {
    if (!declared.has(header)) {
      throw new Error(
        `${context} declares cors.exposeHeaders with "${header}" without declaring that response header: declare it in responseHeaders first, or expose a framework header the endpoint produces`,
      );
    }
  }
}

function assertRequiredExposed(
  args: {
    context: string;
    declaredRateLimits: RuntimeRateLimit[] | undefined;
    options: RawOptions;
  },
  cors: NormalizedCorsDeclaration,
): void {
  const { context, declaredRateLimits, options } = args;
  const exposed = new Set(cors.exposeHeaders);
  const check = (name: string, where: string): void => {
    if (!exposed.has(name) && !CORS_SAFELISTED_RESPONSE_HEADERS.has(name)) {
      throw new Error(
        `${context} declares cors beside the required header "${name}" in ${where} without exposing it: add "${name}" to cors.exposeHeaders so cross-origin code can read it`,
      );
    }
  };
  for (const [name, declaration] of Object.entries(
    normalizedResponseHeaders(options.responseHeaders),
  )) {
    if (declaration.required) {
      check(name, "responseHeaders");
    }
  }
  const errors = assertDeclaredResponses(options.errors as never, "error responses", context);
  for (const [status, entry] of Object.entries(errors)) {
    for (const [name, declaration] of Object.entries(entry.headers ?? {})) {
      if (declaration.required) {
        check(name, `error response headers for status ${status}`);
      }
    }
  }
  if (declaredRateLimits !== undefined) {
    check("retry-after", "the rateLimits 429 error response headers");
  }
}

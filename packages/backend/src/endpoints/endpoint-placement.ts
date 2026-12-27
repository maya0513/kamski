import {
  isCsvOutput,
  isMultipartBody,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
} from "@kamski-js/core";
import {
  assertCorsDeclaration,
  isCorsSafelistedResponseHeader,
  type RuntimeCors,
} from "./cors-declaration.ts";
import { headerFieldNames } from "./declaration-checks-headers.ts";
import type { AnyEndpointOptions } from "./endpoint.ts";
import type { RuntimeIdempotency } from "./idempotency-declaration.ts";
import type { RuntimeRateLimit } from "./rate-limit.ts";
import type { DeclaredResponses, ResponseHeadersDeclaration } from "./requirements.ts";
import type { RuntimeWebhook } from "./webhook-declaration.ts";

export function assertIdempotencyPlacement(
  options: AnyEndpointOptions<DeclaredResponses, ResponseHeadersDeclaration>,
  context: string,
): void {
  if (isSocketOutput(options.output) || isSseOutput(options.output)) {
    throw new Error(
      `${context} declares idempotency beside a ${isSocketOutput(options.output) ? "socket" : "sse"} output: a streamed connection has no completed response to replay, so idempotency belongs to schema and no-content outputs`,
    );
  }
  if (isCsvOutput(options.output)) {
    throw new Error(
      `${context} declares idempotency beside a csv output: a streamed csv body has no bounded completed response to store and replay, so idempotency belongs to schema and no-content outputs`,
    );
  }
  if (isRawOutput(options.output)) {
    throw new Error(
      `${context} declares idempotency beside a raw output: a raw body is not a declared JSON response the store can replay honestly, so idempotency belongs to schema and no-content outputs`,
    );
  }
  if (["GET", "HEAD", "OPTIONS"].includes(options.method)) {
    throw new Error(
      `${context} declares idempotency on a safe method: ${options.method} requests must not change state, so the declaration would promise deduplication the method already forbids needing; declare idempotency on the state-changing endpoint instead`,
    );
  }
  if (isMultipartBody(options.input?.body)) {
    throw new Error(
      `${context} declares idempotency beside a multipart body: file parts have no canonical payload fingerprint, so a reused key could not be checked against the same upload; accept the upload on a non-idempotent endpoint or send the operation as JSON`,
    );
  }
  if (
    options.responseHeaders !== undefined &&
    Object.keys(options.responseHeaders).some(
      (name) => name.toLowerCase() === "idempotency-replayed",
    )
  ) {
    throw new Error(
      `${context} declares idempotency and also declares the idempotency-replayed response header: the declaration owns the header, so remove it from responseHeaders`,
    );
  }
  if (
    options.input?.headers !== undefined &&
    headerFieldNames(options.input.headers).some((name) => name.toLowerCase() === "idempotency-key")
  ) {
    throw new Error(
      `${context} declares idempotency and also declares the idempotency-key header in input.headers: the declaration owns the header, so remove it from input.headers`,
    );
  }
}

export function assertWebhookPlacement(args: {
  context: string;
  declaredIdempotency: RuntimeIdempotency | undefined;
  options: AnyEndpointOptions<DeclaredResponses, ResponseHeadersDeclaration>;
  webhook: RuntimeWebhook;
}): void {
  const { context, declaredIdempotency, options, webhook } = args;
  let streamedKind: string | null = null;
  if (isSocketOutput(options.output)) {
    streamedKind = "socket";
  } else if (isSseOutput(options.output)) {
    streamedKind = "sse";
  } else if (isCsvOutput(options.output)) {
    streamedKind = "csv";
  }
  if (streamedKind !== null) {
    throw new Error(
      `${context} declares webhook beside a ${streamedKind} output: a signed delivery answers with a schema, raw, or no-content output, so the acknowledgement is declared like any other response`,
    );
  }
  if (!["PATCH", "POST", "PUT"].includes(options.method)) {
    throw new Error(
      `${context} declares webhook on method ${options.method}: a signed delivery carries a body on a state-changing method, so declare webhook on POST, PUT, or PATCH`,
    );
  }
  if (options.auth !== "public") {
    throw new Error(
      `${context} declares webhook beside auth requirements: the signature is the authentication, so declare auth: "public" with the webhook declaration and let no session or CSRF requirement stand in for it`,
    );
  }
  if (declaredIdempotency !== undefined) {
    throw new Error(
      `${context} declares both webhook and idempotency: the provider does not send an Idempotency-Key, so deduplicate deliveries on the provider event identity in the handler instead`,
    );
  }
  if (options.input?.body === undefined || isMultipartBody(options.input.body)) {
    throw new Error(
      `${context} declares webhook without a payload schema: declare the verified payload schema as input.body, not as a multipart body, so the framework parses the verified bytes into it`,
    );
  }
  if (
    options.input.headers !== undefined &&
    headerFieldNames(options.input.headers).some(
      (name) => name.toLowerCase() === webhook.signatureHeader,
    )
  ) {
    throw new Error(
      `${context} declares webhook and also declares the ${webhook.signatureHeader} header in input.headers: the declaration owns the signature header, so remove it from input.headers`,
    );
  }
}

function exposableResponseHeaders(args: {
  declaredIdempotency: RuntimeIdempotency | undefined;
  declaredRateLimits: readonly RuntimeRateLimit[] | undefined;
  options: AnyEndpointOptions<DeclaredResponses, ResponseHeadersDeclaration>;
}): ReadonlySet<string> {
  const names = new Set(["x-content-type-options", "x-request-id"]);
  for (const name of Object.keys(args.options.responseHeaders ?? {})) {
    names.add(name.toLowerCase());
  }
  const errors = "errors" in args.options ? args.options.errors : undefined;
  for (const declared of Object.values(errors ?? {})) {
    if ("schema" in declared) {
      for (const name of Object.keys(declared.headers ?? {})) {
        names.add(name.toLowerCase());
      }
    }
  }
  if (args.declaredIdempotency !== undefined) {
    names.add("idempotency-replayed");
  }
  if (args.declaredRateLimits !== undefined) {
    names.add("retry-after");
  }
  return names;
}

function requiredResponseHeaders(args: {
  declaredRateLimits: readonly RuntimeRateLimit[] | undefined;
  options: AnyEndpointOptions<DeclaredResponses, ResponseHeadersDeclaration>;
}): { name: string; subject: string }[] {
  const required: { name: string; subject: string }[] = [];
  const collect = (declaration: ResponseHeadersDeclaration | undefined, subject: string): void => {
    for (const [name, declared] of Object.entries(declaration ?? {})) {
      if (typeof declared === "object" && declared.required === true) {
        required.push({ name: name.toLowerCase(), subject });
      }
    }
  };
  collect(args.options.responseHeaders, "responseHeaders");
  const errors = "errors" in args.options ? args.options.errors : undefined;
  for (const [status, declared] of Object.entries(errors ?? {})) {
    if ("schema" in declared) {
      collect(declared.headers, `error response headers for status ${status}`);
    }
  }
  if (args.declaredRateLimits !== undefined) {
    required.push({ name: "retry-after", subject: "the rateLimits 429 error response headers" });
  }
  return required;
}

function assertCorsPlacement(args: {
  context: string;
  cors: RuntimeCors;
  declaredIdempotency: RuntimeIdempotency | undefined;
  declaredRateLimits: readonly RuntimeRateLimit[] | undefined;
  declaredWebhook: RuntimeWebhook | undefined;
  options: AnyEndpointOptions<DeclaredResponses, ResponseHeadersDeclaration>;
}): void {
  const { context, cors, options } = args;
  if (isSocketOutput(options.output)) {
    throw new Error(
      `${context} declares cors beside a socket output: a WebSocket upgrade is not a CORS request, so remove the cors declaration and let the socket origin check guard the upgrade`,
    );
  }
  if (options.method === "OPTIONS") {
    throw new Error(
      `${context} declares cors on an OPTIONS endpoint: the framework answers preflight from the cors declaration on the target method endpoint, so declare cors there instead`,
    );
  }
  if (args.declaredWebhook !== undefined) {
    throw new Error(
      `${context} declares both cors and webhook: a signed provider delivery is not a browser request and carries no Origin to allow, so remove the cors declaration`,
    );
  }
  const requires = options.auth === "public" ? [] : options.auth.requires;
  if (requires.some((req) => req.kamskiKind === "csrf")) {
    throw new Error(
      `${context} declares cors beside a CSRF requirement: CSRF verification requires a same-origin request with the token header, which the generated client does not send cross-origin, so every cross-origin request would fail; remove the cors declaration or the CSRF requirement`,
    );
  }
  if (requires.some((req) => req.kamskiKind === "session") && !cors.credentials) {
    throw new Error(
      `${context} declares cors beside a session requirement without credentials: true: the browser would not send the session cookie cross-origin and every cross-origin request would answer 401, so declare credentials: true with named trusted origins or remove the cors declaration`,
    );
  }
  for (const required of requiredResponseHeaders(args)) {
    if (
      !isCorsSafelistedResponseHeader(required.name) &&
      !cors.exposeHeaders.includes(required.name)
    ) {
      throw new Error(
        `${context} declares cors beside the required header "${required.name}" in ${required.subject} without exposing it: cross-origin code cannot read that header, so add "${required.name}" to cors.exposeHeaders, make the header optional, or remove the cors declaration`,
      );
    }
  }
  const exposable = exposableResponseHeaders(args);
  for (const name of cors.exposeHeaders) {
    if (!exposable.has(name)) {
      throw new Error(
        `${context} declares cors.exposeHeaders with "${name}": that header is not declared in responseHeaders, a declared error response, or owned by the framework for this endpoint, so declare it in responseHeaders first or remove it from exposeHeaders`,
      );
    }
  }
}

export function declaredCorsOf(args: {
  context: string;
  declaredIdempotency: RuntimeIdempotency | undefined;
  declaredRateLimits: readonly RuntimeRateLimit[] | undefined;
  declaredWebhook: RuntimeWebhook | undefined;
  options: AnyEndpointOptions<DeclaredResponses, ResponseHeadersDeclaration>;
}): RuntimeCors | undefined {
  const declaredCors = assertCorsDeclaration(
    "cors" in args.options ? args.options.cors : undefined,
    args.context,
  );
  if (declaredCors !== undefined) {
    assertCorsPlacement({ ...args, cors: declaredCors });
  }
  return declaredCors;
}

import {
  isCsvOutput,
  isMultipartBody,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
} from "@kamski-js/core";
import {
  assertDeclaredResponses,
  assertRequirementOpenApi,
  declarationProblemMessage,
  requirementDependenciesProblem,
} from "./declaration-checks.ts";
import {
  assertHeadersDeclaration,
  assertResponseHeadersDeclaration,
  assertSocketResponseHeadersDeclaration,
  assertSseDeclaration,
} from "./declaration-checks-headers.ts";
import {
  assertIdempotencyDeclaration,
  mergeIdempotencyErrors,
  type RuntimeIdempotency,
} from "./idempotency-declaration.ts";
import {
  assertCoercePlacement,
  assertFilePlacement,
  describedSchema,
} from "./declaration-checks-schema.ts";
import type { AnyEndpointOptions, RuntimeAccess, SocketOutput } from "./endpoint.ts";
import type { DeclaredResponses, ResponseHeadersDeclaration } from "./requirements.ts";
import type { RuntimeCors } from "./cors-declaration.ts";
import {
  assertIdempotencyPlacement,
  assertWebhookPlacement,
  declaredCorsOf,
} from "./endpoint-placement.ts";
import { assertWebhookDeclaration, type RuntimeWebhook } from "./webhook-declaration.ts";
import {
  assertRateLimitDeclarations,
  rateLimitedErrorDeclaration,
  type RuntimeRateLimit,
} from "./rate-limit.ts";

const METHODS: ReadonlySet<string> = new Set("DELETE GET HEAD OPTIONS PATCH POST PUT".split(" "));

export function assertDeclaration(options: unknown): void {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("endpoint options must be an object");
  }
  const declared = options as Record<string, unknown>;
  if (typeof declared.method !== "string") {
    throw new TypeError(
      `endpoint method must be one of ${[...METHODS].join(", ")}: received ${typeof declared.method}`,
    );
  }
  if (!METHODS.has(declared.method)) {
    throw new Error(
      `endpoint method must be one of ${[...METHODS].join(", ")}: received ${JSON.stringify(declared.method)}`,
    );
  }
  if (typeof declared.path !== "string") {
    throw new TypeError("endpoint path must be a string");
  }
  const output = declared.output as { run?: unknown } | undefined;
  if (
    output === undefined ||
    (typeof output.run !== "function" &&
      !isCsvOutput(output) &&
      !isRawOutput(output) &&
      !isSocketOutput(output) &&
      !isSseOutput(output))
  ) {
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} must declare an output schema, a csv output, a raw output, an sse output, or a socket output`,
    );
  }
  const authValue: unknown = declared.auth;
  const authIsValid =
    authValue === "public" ||
    (typeof authValue === "object" &&
      authValue !== null &&
      Array.isArray((authValue as { requires?: unknown }).requires));
  if (!authIsValid) {
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} must declare auth: "public" or { requires: [...] } (default is deny)`,
    );
  }
  const requiresValue = (authValue as { requires?: unknown } | null)?.requires;
  if (Array.isArray(requiresValue) && requiresValue.length === 0) {
    throw new Error(
      `endpoint ${declared.method} ${declared.path} declares auth with an empty requires list: declare at least one requirement, or use "public"`,
    );
  }
}

export function assertInputDeclarations(options: AnyEndpointOptions, context: string): void {
  if (isSocketOutput(options.output) && options.input?.body !== undefined) {
    throw new Error(
      `${context} declares a body input beside a socket output: a socket connection carries params, query, and headers, and messages carry the rest`,
    );
  }
  assertFilePlacement("params", options.input?.params?.description, context);
  if (options.input?.headers !== undefined) {
    assertHeadersDeclaration(options.input.headers, context);
  }
  if (options.input?.query !== undefined) {
    const queryDescription = describedSchema("its query schema", options.input.query, context);
    assertFilePlacement("query", queryDescription, context);
  }
  const bodyOption = options.input?.body,
    bodySchema = isMultipartBody(bodyOption) ? bodyOption.schema : bodyOption;
  if (!isMultipartBody(bodyOption) && bodySchema !== undefined) {
    const bodyDescription = describedSchema("its JSON body schema", bodySchema, context),
      webhookValue: unknown = "webhook" in options ? options.webhook : undefined,
      formWebhook =
        typeof webhookValue === "object" &&
        webhookValue !== null &&
        Reflect.get(webhookValue, "contentType") === "application/x-www-form-urlencoded";
    if (!formWebhook) {
      assertCoercePlacement("body", bodyDescription, context);
    }
    assertFilePlacement("body", bodyDescription, context);
  }
}

function frameworkErrors(args: {
  context: string;
  declaredErrors: DeclaredResponses | undefined;
  declaredIdempotency: RuntimeIdempotency | undefined;
  declaredRateLimits: readonly RuntimeRateLimit[] | undefined;
}): DeclaredResponses | undefined {
  const withIdempotencyErrors =
    args.declaredIdempotency === undefined
      ? args.declaredErrors
      : mergeIdempotencyErrors(args.declaredErrors, args.context);
  return args.declaredRateLimits === undefined
    ? withIdempotencyErrors
    : { ...withIdempotencyErrors, 429: rateLimitedErrorDeclaration() };
}

function assertSocketDeclaration(args: {
  method: string;
  output: SocketOutput;
  context: string;
  declared: readonly unknown[];
}): void {
  const { context, declared, method } = args;
  const { output } = args;
  if (method !== "GET") {
    throw new Error(
      `${context} declares a socket output with method ${method}: a socket endpoint declares method "GET"`,
    );
  }
  const { receive, send } = output.messages;
  if (typeof receive.run !== "function" || typeof send.run !== "function") {
    throw new TypeError(
      `${context} declares a socket output without message schemas: declare socket({ receive, send }) with a schema for each direction`,
    );
  }
  if (declared.some((value) => value !== undefined)) {
    throw new Error(
      `${context} declares status, errors, or rateLimits beside a socket output: those belong to schema and raw outputs`,
    );
  }
}

function declaredRateLimitsOf(
  options: AnyEndpointOptions<DeclaredResponses, ResponseHeadersDeclaration>,
  context: string,
): readonly RuntimeRateLimit[] | undefined {
  if ("rateLimit" in options) {
    throw new Error(
      `${context} declares rateLimit: declare rateLimits as an array of rate limit declarations, one per independent limit`,
    );
  }
  return assertRateLimitDeclarations(
    "rateLimits" in options ? options.rateLimits : undefined,
    context,
  );
}

function declaredWebhookOf(args: {
  context: string;
  declaredIdempotency: RuntimeIdempotency | undefined;
  options: AnyEndpointOptions<DeclaredResponses, ResponseHeadersDeclaration>;
}): RuntimeWebhook | undefined {
  const declaredWebhook = assertWebhookDeclaration(
    "webhook" in args.options ? args.options.webhook : undefined,
    args.context,
  );
  if (declaredWebhook !== undefined) {
    assertWebhookPlacement({ ...args, webhook: declaredWebhook });
  }
  return declaredWebhook;
}

export function assertOutputAndResponses(
  options: AnyEndpointOptions<DeclaredResponses, ResponseHeadersDeclaration>,
  context: string,
): {
  declaredIdempotency: RuntimeIdempotency | undefined;
  declaredRateLimits: readonly RuntimeRateLimit[] | undefined;
  declaredWebhook: RuntimeWebhook | undefined;
  declaredCors: RuntimeCors | undefined;
  declaredStatus: number | undefined;
  declaredErrors: DeclaredResponses | undefined;
  declaredResponseHeaders: ResponseHeadersDeclaration | undefined;
} {
  const declaredStatus = "status" in options ? options.status : undefined,
    declaredErrors = "errors" in options ? options.errors : undefined,
    declaredResponseHeaders = "responseHeaders" in options ? options.responseHeaders : undefined,
    declaredRateLimits = declaredRateLimitsOf(options, context),
    declaredIdempotency = assertIdempotencyDeclaration(
      "idempotency" in options ? options.idempotency : undefined,
      context,
    ),
    declaredWebhook = declaredWebhookOf({ context, declaredIdempotency, options }),
    declaredCors = declaredCorsOf({
      context,
      declaredIdempotency,
      declaredRateLimits,
      declaredWebhook,
      options,
    });
  if (declaredIdempotency !== undefined) {
    assertIdempotencyPlacement(options, context);
  }
  if (isSocketOutput(options.output)) {
    assertSocketDeclaration({
      context,
      declared: [declaredStatus, declaredErrors, declaredRateLimits],
      method: options.method,
      output: options.output,
    });
    assertSocketResponseHeadersDeclaration(declaredResponseHeaders, context);
  } else if (isSseOutput(options.output)) {
    assertSseDeclaration(options.output, options.method, context);
    if (
      declaredStatus !== undefined ||
      declaredErrors !== undefined ||
      declaredRateLimits !== undefined
    ) {
      throw new Error(
        `${context} declares status, errors, or rateLimits beside sse events: the success status, error responses, and rate limits belong to schema and raw outputs`,
      );
    }
  } else if (!isCsvOutput(options.output) && !isRawOutput(options.output)) {
    const outputDescription = describedSchema("its output schema", options.output, context);
    assertCoercePlacement("output", outputDescription, context);
  }
  if (
    declaredStatus !== undefined &&
    (!Number.isInteger(declaredStatus) || declaredStatus < 200 || declaredStatus > 299)
  ) {
    throw new Error(
      `${context} declares status ${declaredStatus}: the success status is an integer from 200 to 299`,
    );
  }
  assertDeclaredResponses(declaredErrors, "error responses", context);
  assertResponseHeadersDeclaration(declaredResponseHeaders, "responseHeaders", context);
  if (declaredRateLimits !== undefined && declaredErrors?.[429] !== undefined) {
    throw new Error(
      `${context} declares both rateLimits and a 429 error response: the rateLimits declaration carries the 429 response`,
    );
  }
  return {
    declaredErrors: frameworkErrors({
      context,
      declaredErrors,
      declaredIdempotency,
      declaredRateLimits,
    }),
    declaredIdempotency,
    declaredRateLimits,
    declaredWebhook,
    declaredCors,
    declaredResponseHeaders,
    declaredStatus,
  };
}

export function assertAccessDeclarations(args: {
  access: RuntimeAccess;
  method: string;
  path: string;
  context: string;
}): void {
  const { access, method, path, context } = args;
  if (access.kind !== "required") {
    return;
  }
  if (
    !["GET", "HEAD", "OPTIONS"].includes(method) &&
    access.requires.some((req) => req.kamskiKind === "session") &&
    !access.requires.some((req) => req.kamskiKind === "csrf")
  ) {
    throw new Error(
      `endpoint ${method} ${path} uses a session requirement on a state-changing method without a CSRF requirement`,
    );
  }
  for (const req of access.requires) {
    assertRequirementOpenApi(req, context);
  }
  const problem = requirementDependenciesProblem(access.requires);
  if (problem !== null) {
    throw new Error(declarationProblemMessage(problem, context));
  }
}

import { isMultipartBody, isRawOutput, isSocketOutput, isSseOutput } from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";
import {
  assertCoercePlacement,
  assertDeclaredResponses,
  assertFilePlacement,
  assertHeadersDeclaration,
  assertRequirementOpenApi,
  assertResponseHeadersDeclaration,
  assertSseDeclaration,
  declarationProblemMessage,
  describedSchema,
  requirementDependenciesProblem,
} from "./declaration-checks.ts";
import type {
  EndpointOptions,
  InputSpec,
  RuntimeAccess,
  SocketEndpointOptions,
  SocketOutput,
  SseEndpointOptions,
} from "./endpoint.ts";
import type { DeclaredResponses, Requirement, ResponseHeadersDeclaration } from "./requirements.ts";
import {
  assertRateLimitDeclaration,
  rateLimitedErrorDeclaration,
  type RuntimeRateLimit,
} from "./rate-limit.ts";

const METHODS: ReadonlySet<string> = new Set("DELETE GET HEAD OPTIONS PATCH POST PUT".split(" "));

export function assertDeclaration(options: unknown): void {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("endpoint options must be an object");
  }
  const declared = options as Record<string, unknown>;
  if (typeof declared.method !== "string" || !METHODS.has(declared.method)) {
    throw new TypeError(
      `endpoint method must be one of ${[...METHODS].join(", ")}: received ${typeof declared.method === "string" ? JSON.stringify(declared.method) : typeof declared.method}`,
    );
  }
  if (typeof declared.path !== "string") {
    throw new TypeError("endpoint path must be a string");
  }
  const output = declared.output as { run?: unknown } | undefined;
  if (
    output === undefined ||
    (typeof output.run !== "function" &&
      !isRawOutput(output) &&
      !isSocketOutput(output) &&
      !isSseOutput(output))
  ) {
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} must declare an output schema, a raw output, an sse output, or a socket output`,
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
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} declares auth with an empty requires list: declare at least one requirement, or use "public"`,
    );
  }
}

export function assertInputDeclarations(
  options:
    | EndpointOptions<InputSpec, unknown, readonly Requirement<unknown, never>[]>
    | SocketEndpointOptions<
        InputSpec,
        Schema<unknown>,
        Schema<unknown>,
        readonly Requirement<unknown, never>[]
      >
    | SseEndpointOptions<
        InputSpec,
        Record<string, Schema<unknown>>,
        readonly Requirement<unknown, never>[]
      >,
  context: string,
): void {
  if (isSocketOutput(options.output) && options.input?.body !== undefined) {
    throw new TypeError(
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
    const bodyDescription = describedSchema("its JSON body schema", bodySchema, context);
    assertCoercePlacement("body", bodyDescription, context);
    assertFilePlacement("body", bodyDescription, context);
  }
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
    throw new TypeError(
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
    throw new TypeError(
      `${context} declares status, errors, responseHeaders, or rateLimit beside a socket output: those belong to schema and raw outputs`,
    );
  }
}

export function assertOutputAndResponses(
  options:
    | EndpointOptions<
        InputSpec,
        unknown,
        readonly Requirement<unknown, never>[],
        DeclaredResponses,
        ResponseHeadersDeclaration
      >
    | SocketEndpointOptions<
        InputSpec,
        Schema<unknown>,
        Schema<unknown>,
        readonly Requirement<unknown, never>[]
      >
    | SseEndpointOptions<
        InputSpec,
        Record<string, Schema<unknown>>,
        readonly Requirement<unknown, never>[]
      >,
  context: string,
): {
  declaredRateLimit: RuntimeRateLimit | undefined;
  declaredStatus: number | undefined;
  declaredErrors: DeclaredResponses | undefined;
  declaredResponseHeaders: ResponseHeadersDeclaration | undefined;
} {
  const declaredStatus = "status" in options ? options.status : undefined,
    declaredErrors = "errors" in options ? options.errors : undefined,
    declaredResponseHeaders = "responseHeaders" in options ? options.responseHeaders : undefined,
    declaredRateLimit = assertRateLimitDeclaration(
      "rateLimit" in options ? options.rateLimit : undefined,
      context,
    );
  if (isSocketOutput(options.output)) {
    assertSocketDeclaration({
      context,
      declared: [declaredStatus, declaredErrors, declaredResponseHeaders, declaredRateLimit],
      method: options.method,
      output: options.output,
    });
  } else if (isSseOutput(options.output)) {
    assertSseDeclaration(options.output, options.method, context);
    if (
      declaredStatus !== undefined ||
      declaredErrors !== undefined ||
      declaredResponseHeaders !== undefined ||
      declaredRateLimit !== undefined
    ) {
      throw new TypeError(
        `${context} declares status, errors, responseHeaders, or rateLimit beside sse events: the success status, error responses, response headers, and rate limit belong to schema and raw outputs`,
      );
    }
  } else if (!isRawOutput(options.output)) {
    const outputDescription = describedSchema("its output schema", options.output, context);
    assertCoercePlacement("output", outputDescription, context);
  }
  if (
    declaredStatus !== undefined &&
    (!Number.isInteger(declaredStatus) || declaredStatus < 200 || declaredStatus > 299)
  ) {
    throw new TypeError(
      `${context} declares status ${declaredStatus}: the success status is an integer from 200 to 299`,
    );
  }
  assertDeclaredResponses(declaredErrors, "error responses", context);
  assertResponseHeadersDeclaration(declaredResponseHeaders, "responseHeaders", context);
  if (declaredRateLimit !== undefined && declaredErrors?.[429] !== undefined) {
    throw new TypeError(
      `${context} declares both rateLimit and a 429 error response: the rateLimit declaration carries the 429 response`,
    );
  }
  return {
    declaredErrors:
      declaredRateLimit === undefined
        ? declaredErrors
        : { ...declaredErrors, 429: rateLimitedErrorDeclaration() },
    declaredRateLimit,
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
    throw new TypeError(
      `endpoint ${method} ${path} uses a session requirement on a state-changing method without a CSRF requirement`,
    );
  }
  for (const req of access.requires) {
    assertRequirementOpenApi(req, context);
  }
  const problem = requirementDependenciesProblem(access.requires);
  if (problem !== null) {
    throw new TypeError(declarationProblemMessage(problem, context));
  }
}

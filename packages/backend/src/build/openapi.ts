import type { RouteEntry } from "../endpoints/route-entry.ts";
import {
  isMultipartBody,
  isCsvOutput,
  isNoContentOutput,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
  type SseOutput,
} from "../endpoints/endpoint.ts";
import { endpointContext } from "../endpoints/declaration-checks.ts";
import {
  accessDescription,
  type AccessDescription,
  addResponsePart,
  declaredResponseParts,
  emptyAccess,
  headerParametersOf,
  mergeResponseParts,
  openApiResponseHeaders,
  responsesFromParts,
  statusDescription,
  type DeclaredResponsePart,
} from "./openapi-access.ts";
import { parametersFrom, schemaToJsonSchema, type JsonSchema } from "./openapi-schema.ts";
import {
  applyCorsPreflightOperations,
  decorateCors,
  decorateIdempotency,
  decorateWebhook,
  openApiPathKey,
  operationDescription,
} from "./openapi-decorations.ts";
import type { OpenApiOptions } from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";

export type { OpenApiOptions } from "@kamski-js/core";
export { schemaToJsonSchema, type JsonSchema } from "./openapi-schema.ts";
const VALIDATION_ERROR_SCHEMA: JsonSchema = {
  properties: {
    error: { const: "validation_failed" },
    issues: {
      items: {
        properties: {
          code: { type: "string" },
          message: { type: "string" },
          params: {
            additionalProperties: { anyOf: [{ type: "string" }, { type: "number" }] },
            type: "object",
          },
          path: {
            items: { anyOf: [{ type: "string" }, { type: "number" }] },
            type: "array",
          },
        },
        required: ["path", "code", "message"],
        type: "object",
      },
      type: "array",
    },
  },
  required: ["error", "issues"],
  type: "object",
};

function errorSchema(code: string): JsonSchema {
  return {
    properties: { error: { const: code } },
    required: ["error"],
    type: "object",
  };
}

const UNAUTHORIZED_SCHEMA = errorSchema("unauthorized");
const CSRF_FAILED_SCHEMA = errorSchema("csrf_failed");
const NOT_FOUND_SCHEMA = errorSchema("not_found");
const PAYLOAD_TOO_LARGE_SCHEMA = errorSchema("payload_too_large");
const UNSUPPORTED_MEDIA_TYPE_SCHEMA = errorSchema("unsupported_media_type");

const INTERNAL_ERROR_SCHEMA: JsonSchema = {
  properties: { error: { enum: ["internal_error", "response_validation_failed"] } },
  required: ["error"],
  type: "object",
};

function sseEventsSchema(output: SseOutput, context: string): JsonSchema {
  const entries: [string, Schema<unknown>][] = Object.entries(output.events);
  if (output.error !== undefined) {
    entries.push(["error", output.error]);
  }
  return {
    oneOf: entries.map(([name, schema]) => ({
      properties: {
        data: schemaToJsonSchema(schema, `its sse event "${name}" schema`, context),
        event: { const: name },
      },
      required: ["data", "event"],
      type: "object",
    })),
  };
}

interface SchemeState {
  securitySchemes: Record<string, Record<string, unknown>>;
  schemeNameByCookie: Map<string, string>;
  schemeNameByWebhookHeader: Map<string, string>;
}

function securityFor(args: {
  access: AccessDescription;
  state: SchemeState;
  context: string;
  webhookHeader: string | undefined;
}): Record<string, string[]> {
  const { access, context, state, webhookHeader } = args;
  const security: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  for (const cookieName of access.sessionCookies) {
    let schemeName = state.schemeNameByCookie.get(cookieName);
    if (schemeName === undefined) {
      schemeName =
        state.schemeNameByCookie.size === 0
          ? "sessionCookie"
          : `sessionCookie${state.schemeNameByCookie.size + 1}`;
      state.schemeNameByCookie.set(cookieName, schemeName);
      state.securitySchemes[schemeName] = { in: "cookie", name: cookieName, type: "apiKey" };
    }
    security[schemeName] = [];
  }
  if (webhookHeader !== undefined) {
    let schemeName = state.schemeNameByWebhookHeader.get(webhookHeader);
    if (schemeName === undefined) {
      schemeName =
        state.schemeNameByWebhookHeader.size === 0
          ? "webhookSignature"
          : `webhookSignature${state.schemeNameByWebhookHeader.size + 1}`;
      state.schemeNameByWebhookHeader.set(webhookHeader, schemeName);
      state.securitySchemes[schemeName] = { in: "header", name: webhookHeader, type: "apiKey" };
    }
    security[schemeName] = [];
  }
  for (const declared of access.securitySchemes) {
    const existing = state.securitySchemes[declared.name];
    if (existing === undefined) {
      state.securitySchemes[declared.name] = declared.scheme;
    } else if (JSON.stringify(existing) !== JSON.stringify(declared.scheme)) {
      throw new Error(
        `${context} declares the OpenAPI security scheme "${declared.name}" with a definition that differs from an earlier declaration`,
      );
    }
    security[declared.name] = [];
  }
  return security;
}

function successParts(endpoint: RouteEntry["endpoint"], context: string): DeclaredResponsePart[] {
  const headers = openApiResponseHeaders(endpoint.responseHeaders);
  if (isSseOutput(endpoint.output)) {
    return [
      {
        contentType: "text/event-stream",
        description: statusDescription(endpoint.status),
        ...(headers === undefined ? {} : { headers }),
        schema: sseEventsSchema(endpoint.output, context),
      },
    ];
  }
  if (isSocketOutput(endpoint.output)) {
    return [
      {
        contentType: "application/json",
        description: "WebSocket upgrade; messages follow the declared socket schemas",
        ...(headers === undefined ? {} : { headers }),
        schema: {},
      },
    ];
  }
  if (isNoContentOutput(endpoint.output)) {
    return [
      {
        description: statusDescription(endpoint.status),
        ...(headers === undefined ? {} : { headers }),
      },
    ];
  }
  if (isCsvOutput(endpoint.output)) {
    return [
      {
        contentType: endpoint.output.contentType,
        description: statusDescription(endpoint.status),
        ...(headers === undefined ? {} : { headers }),
        schema: { type: "string" },
      },
    ];
  }
  if (isRawOutput(endpoint.output)) {
    return endpoint.output.contentTypes.map((contentType) => ({
      contentType,
      description: statusDescription(endpoint.status),
      ...(headers === undefined ? {} : { headers }),
      schema: {},
    }));
  }
  return [
    {
      contentType: "application/json",
      description: statusDescription(endpoint.status),
      ...(headers === undefined ? {} : { headers }),
      schema: schemaToJsonSchema(endpoint.output, "its output schema", context),
    },
  ];
}

function addFrameworkParts(args: {
  parts: Map<number, DeclaredResponsePart[]>;
  access: AccessDescription;
  hasInput: boolean;
  hasBody: boolean;
}): void {
  const { parts, access, hasInput, hasBody } = args;
  if (hasInput) {
    addResponsePart({
      description: "Validation failed",
      parts,
      schema: VALIDATION_ERROR_SCHEMA,
      status: 400,
    });
  }
  if (access.sessionCookies.length > 0) {
    addResponsePart({
      description: "Unauthorized",
      parts,
      schema: UNAUTHORIZED_SCHEMA,
      status: 401,
    });
  }
  if (access.csrfHeaders.length > 0) {
    addResponsePart({
      description: "CSRF verification failed",
      parts,
      schema: CSRF_FAILED_SCHEMA,
      status: 403,
    });
  }
  addResponsePart({ description: "Not found", parts, schema: NOT_FOUND_SCHEMA, status: 404 });
  if (hasBody) {
    addResponsePart({
      description: "Payload too large",
      parts,
      schema: PAYLOAD_TOO_LARGE_SCHEMA,
      status: 413,
    });
    addResponsePart({
      description: "Unsupported media type",
      parts,
      schema: UNSUPPORTED_MEDIA_TYPE_SCHEMA,
      status: 415,
    });
  }
  addResponsePart({
    description: "Internal server error",
    parts,
    schema: INTERNAL_ERROR_SCHEMA,
    status: 500,
  });
}

function requestBodyOf(
  endpoint: RouteEntry["endpoint"],
  context: string,
): Record<string, unknown> | undefined {
  const { body } = endpoint.input;
  if (body === undefined) {
    return undefined;
  }
  const multipart = isMultipartBody(body);
  let media = "application/json",
    subject = "its JSON body schema";
  if (multipart) {
    media = "multipart/form-data";
    subject = "its multipart body schema";
  } else if (endpoint.webhook !== undefined) {
    media = endpoint.webhook.contentType;
    subject = "its webhook body schema";
  }
  const schema = schemaToJsonSchema(multipart ? body.schema : body, subject, context);
  return { content: { [media]: { schema } }, required: true };
}

export function generateOpenApi(
  routes: readonly RouteEntry[],
  options: OpenApiOptions,
): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = Object.create(null) as Record<
      string,
      Record<string, unknown>
    >,
    securitySchemes: Record<string, Record<string, unknown>> = Object.create(null) as Record<
      string,
      Record<string, unknown>
    >,
    schemeNameByCookie = new Map<string, string>(),
    schemeNameByWebhookHeader = new Map<string, string>();
  for (const entry of routes) {
    const { endpoint } = entry;
    const pathKey = openApiPathKey(entry.path),
      context = endpointContext(entry.method, entry.path),
      access =
        endpoint.access.kind === "required"
          ? accessDescription(endpoint.access.requires, context)
          : emptyAccess(),
      restNames = new Set(entry.segments.flatMap((s) => (s.kind === "rest" ? [s.name] : []))),
      parameters = [
        ...parametersFrom(endpoint.input.params, "path", { context, restNames }),
        ...parametersFrom(endpoint.input.query, "query", { context }),
        ...headerParametersOf(
          access,
          parametersFrom(endpoint.input.headers, "header", { context }),
        ),
      ];
    const operation: Record<string, unknown> = {},
      description = operationDescription(access, endpoint);
    if (description !== undefined) {
      operation.description = description;
    }
    if (access.requirementNames.length > 0) {
      operation["x-kamski-requirements"] = access.requirementNames;
    }
    if (endpoint.rateLimits !== undefined) {
      operation["x-kamski-rate-limits"] = endpoint.rateLimits.map((rateLimit) => ({
        count: rateLimit.count,
        key: rateLimit.keyKind,
        limit: rateLimit.limit,
        ...(rateLimit.onMissingIp === undefined ? {} : { onMissingIp: rateLimit.onMissingIp }),
        windowSeconds: rateLimit.windowSeconds,
      }));
    }
    if (parameters.length > 0) {
      operation.parameters = parameters;
    }
    const { body } = endpoint.input,
      requestBody = requestBodyOf(endpoint, context);
    if (requestBody !== undefined) {
      operation.requestBody = requestBody;
    }
    const security = securityFor({
      access,
      context,
      state: { schemeNameByCookie, schemeNameByWebhookHeader, securitySchemes },
      webhookHeader: endpoint.webhook?.signatureHeader,
    });
    if (Object.keys(security).length > 0) {
      operation.security = [security];
    }
    const parts = new Map<number, DeclaredResponsePart[]>([
      [endpoint.status, successParts(endpoint, context)],
    ]);
    mergeResponseParts(
      parts,
      declaredResponseParts({
        context,
        marked: true,
        responses: endpoint.errors,
        subject: "error",
      }),
    );
    decorateIdempotency({ endpoint, operation, parameters, parts });
    decorateWebhook({ endpoint, operation, parameters, parts });
    decorateCors({
      endpoint,
      operation,
      parts,
      siblings: routes.filter((s) => s.path === entry.path),
    });
    mergeResponseParts(parts, access.responseParts);
    addFrameworkParts({
      access,
      hasBody: body !== undefined,
      hasInput:
        endpoint.input.params !== undefined ||
        endpoint.input.query !== undefined ||
        endpoint.input.headers !== undefined ||
        body !== undefined,
      parts,
    });
    operation.responses = responsesFromParts(parts);
    let item = paths[pathKey];
    if (item === undefined) {
      item = {};
      paths[pathKey] = item;
    }
    item[entry.method.toLowerCase()] = operation;
  }
  applyCorsPreflightOperations(paths, routes);
  return {
    ...(Object.keys(securitySchemes).length === 0 ? {} : { components: { securitySchemes } }),
    info: { title: options.title, version: options.version },
    openapi: "3.1.0",
    paths,
  };
}

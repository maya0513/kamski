import { isRawOutput, type RawOutput, type SocketOutput, type SseOutput } from "@kamski-js/core";
import type { Endpoint } from "../endpoints/endpoint.ts";
import type { Requirement } from "../endpoints/endpoint-options.ts";
import type { RouteEntry } from "../endpoints/route-entry.ts";
import { outputKindOf } from "../endpoints/declaration-state.ts";
import { transportOf } from "../endpoints/transport-declaration.ts";
import {
  addPart,
  statusDescription,
  type DeclaredResponsePart,
  type OpenApiHeader,
} from "./openapi-access.ts";
import { errorBodySchema, schemaToJsonSchema, validationErrorSchema } from "./openapi-schema.ts";

export type Parts = Map<number, DeclaredResponsePart[]>;
export type Parameter = Record<string, unknown>;

export interface SchemeRegistry {
  byKey: Map<string, string>;
  schemes: Record<string, Record<string, unknown>>;
}

export function registerScheme(
  registry: SchemeRegistry,
  baseName: string,
  scheme: Record<string, unknown>,
  dedupeKey: string,
): string {
  const existing = registry.byKey.get(dedupeKey);
  if (existing !== undefined) {
    return existing;
  }
  let name = baseName;
  let suffix = 2;
  while (registry.schemes[name] !== undefined) {
    name = `${baseName}${suffix}`;
    suffix += 1;
  }
  registry.schemes[name] = scheme;
  registry.byKey.set(dedupeKey, name);
  return name;
}

function registerNamedScheme(
  registry: SchemeRegistry,
  name: string,
  scheme: Record<string, unknown>,
): string {
  const existing = registry.schemes[name];
  if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(scheme)) {
    throw new Error(
      `endpoint declares the OpenAPI security scheme "${name}" with a definition that differs from an earlier declaration`,
    );
  }
  registry.schemes[name] = scheme;
  return name;
}

export function contextOf(entry: RouteEntry): string {
  return `endpoint ${entry.method} ${entry.path}`;
}

function declaredHeaders(
  headers: Endpoint["responseHeaders"] | undefined,
): Record<string, OpenApiHeader> | undefined {
  const entries = Object.entries(headers ?? {});
  if (entries.length === 0) {
    return undefined;
  }
  const result: Record<string, OpenApiHeader> = {};
  for (const [name, rawDeclaration] of entries) {
    const declaration =
      typeof rawDeclaration === "string"
        ? { description: rawDeclaration, required: false }
        : rawDeclaration;
    result[name.toLowerCase()] = {
      ...(declaration.description === undefined ? {} : { description: declaration.description }),
      required: declaration.required ?? false,
      schema: { type: "string" },
    };
  }
  return result;
}

export function successPart(entry: RouteEntry): DeclaredResponsePart {
  const { endpoint } = entry;
  const kind = outputKindOf(endpoint.output);
  const headers = declaredHeaders(endpoint.responseHeaders);
  const base: DeclaredResponsePart = {
    description: statusDescription(endpoint.status),
    ...(headers === undefined ? {} : { headers }),
  };
  switch (kind) {
    case "no-content": {
      return base;
    }
    case "raw": {
      const raw = endpoint.output as RawOutput;
      return { ...base, contentType: raw.contentTypes[0] };
    }
    case "csv": {
      return {
        ...base,
        contentType: "text/csv; charset=utf-8",
        schema: { type: "string" },
      };
    }
    case "sse": {
      const output = endpoint.output as SseOutput;
      return {
        ...base,
        contentType: "text/event-stream",
        schema: {
          oneOf: [
            ...Object.entries(output.events).map(([name, schema]) => ({
              properties: {
                data: schemaToJsonSchema(
                  schema,
                  `its sse event "${name}" schema`,
                  contextOf(entry),
                ),
                event: { const: name },
              },
              required: ["data", "event"],
              type: "object",
            })),
            ...(output.error === undefined
              ? []
              : [
                  {
                    properties: {
                      data: schemaToJsonSchema(
                        output.error,
                        "its sse error schema",
                        contextOf(entry),
                      ),
                      event: { const: "error" },
                    },
                    required: ["data", "event"],
                    type: "object",
                  },
                ]),
          ],
        },
      };
    }
    case "socket": {
      const output = endpoint.output as SocketOutput;
      return {
        ...base,
        contentType: "application/json",
        description: "WebSocket upgrade",
        schema: {
          properties: {
            receive: schemaToJsonSchema(
              output.receive,
              "its socket receive schema",
              contextOf(entry),
            ),
            send: schemaToJsonSchema(output.send, "its socket send schema", contextOf(entry)),
          },
          type: "object",
        },
      };
    }
    default: {
      return {
        ...base,
        contentType: "application/json",
        schema: schemaToJsonSchema(endpoint.output as never, "its output schema", contextOf(entry)),
      };
    }
  }
}

export function declaredErrorParts(entry: RouteEntry, parts: Parts): void {
  const { endpoint } = entry;
  for (const [statusText, declared] of Object.entries(endpoint.errors ?? {})) {
    const status = Number(statusText);
    const headers: Record<string, OpenApiHeader> = {
      ...declaredHeaders(declared.headers),
      "x-kamski-declared-error": {
        description: "Marks a response produced from the declared error shape.",
        required: true,
        schema: { const: "1", type: "string" },
      },
    };
    if (status === 429 && endpoint.rateLimits !== undefined) {
      headers["retry-after"] = {
        description: "Seconds to wait before retrying.",
        required: true,
        schema: { type: "string" },
      };
    }
    if (isRawOutput(declared.schema)) {
      for (const contentType of declared.schema.contentTypes) {
        addPart(parts, status, {
          contentType,
          description: declared.description ?? statusDescription(status),
          headers,
        });
      }
    } else {
      addPart(parts, status, {
        contentType: "application/json",
        description: declared.description ?? statusDescription(status),
        headers,
        schema: schemaToJsonSchema(
          declared.schema,
          `its error schema for status ${status}`,
          contextOf(entry),
        ),
      });
    }
  }
}

export function frameworkParts(entry: RouteEntry, parts: Parts): void {
  const { endpoint } = entry;
  const hasInput =
    endpoint.input?.params !== undefined ||
    endpoint.input?.query !== undefined ||
    endpoint.input?.headers !== undefined ||
    endpoint.input?.body !== undefined;
  if (hasInput) {
    addPart(parts, 400, {
      contentType: "application/json",
      description: "Validation failed",
      schema: validationErrorSchema(),
    });
  }
  if (endpoint.input?.body !== undefined) {
    addPart(parts, 413, {
      contentType: "application/json",
      description: "Payload too large",
      schema: errorBodySchema("payload_too_large"),
    });
    addPart(parts, 415, {
      contentType: "application/json",
      description: "Unsupported media type",
      schema: errorBodySchema("unsupported_media_type"),
    });
  }
  const transport = transportOf(endpoint);
  if (["DELETE", "PATCH", "POST", "PUT"].includes(endpoint.method) && transport.length === 1) {
    if (transport[0] === "form") {
      addPart(parts, 403, {
        contentType: "application/json",
        description: "Transport not accepted",
        schema: errorBodySchema("transport_not_accepted"),
      });
    } else {
      addPart(parts, 403, {
        contentType: "text/html",
        description: "Native form submission not accepted",
        schema: { type: "string" },
      });
    }
  }
  addPart(parts, 404, {
    contentType: "application/json",
    description: "Not found",
    schema: errorBodySchema("not_found"),
  });
  addPart(parts, 500, {
    contentType: "application/json",
    description: "Internal server error",
    schema: {
      properties: {
        error: { enum: ["internal_error", "response_validation_failed"] },
      },
      required: ["error"],
      type: "object",
    },
  });
}

export function requirementParts(
  entry: RouteEntry,
  parts: Parts,
  parameters: Parameter[],
  registry: SchemeRegistry,
  security: Record<string, string[]>[],
): string[] {
  const { endpoint } = entry;
  const descriptions: string[] = [];
  if (endpoint.access?.kind !== "required") {
    return descriptions;
  }
  for (const requirement of endpoint.access.requires) {
    requirementPart(entry, requirement, parts, parameters, registry, security);
    if (requirement.openapi?.description !== undefined) {
      descriptions.push(requirement.openapi.description);
    }
  }
  return descriptions;
}

function addHeaderParameter(parameters: Parameter[], name: string, required: boolean): void {
  const existing = parameters.find(
    (parameter) =>
      parameter.in === "header" && String(parameter.name).toLowerCase() === name.toLowerCase(),
  );
  if (existing !== undefined) {
    existing.required = existing.required === true || required;
    return;
  }
  parameters.push({
    in: "header",
    name: name.toLowerCase(),
    required,
    schema: { type: "string" },
  });
}

function requirementPart(
  entry: RouteEntry,
  requirement: Requirement,
  parts: Parts,
  parameters: Parameter[],
  registry: SchemeRegistry,
  security: Record<string, string[]>[],
): void {
  const context = contextOf(entry);
  if (requirement.kamskiKind === "session") {
    if (requirement.kamskiCookieName === undefined) {
      throw new Error(`${context} declares a session requirement without a cookie name`);
    }
    const name = registerScheme(
      registry,
      "sessionCookie",
      { in: "cookie", name: requirement.kamskiCookieName, type: "apiKey" },
      `session:${requirement.kamskiCookieName}`,
    );
    if (!security.some((entrySecurity) => name in entrySecurity)) {
      security.push({ [name]: [] });
    }
    addPart(parts, 401, {
      contentType: "application/json",
      description: "Unauthorized",
      schema: errorBodySchema("unauthorized"),
    });
  }
  if (requirement.kamskiKind === "csrf") {
    if (requirement.kamskiHeaderName === undefined) {
      throw new Error(`${context} declares a CSRF requirement without a header name`);
    }
    addHeaderParameter(parameters, requirement.kamskiHeaderName, true);
    addPart(parts, 403, {
      contentType: "application/json",
      description: "CSRF verification failed",
      schema: errorBodySchema("csrf_failed"),
    });
  }
  const { openapi } = requirement;
  if (openapi?.securityScheme !== undefined) {
    const name = registerNamedScheme(
      registry,
      openapi.securityScheme.name,
      openapi.securityScheme.scheme,
    );
    if (!security.some((entrySecurity) => name in entrySecurity)) {
      security.push({ [name]: [] });
    }
  }
  if (openapi?.headerParameter !== undefined) {
    addHeaderParameter(
      parameters,
      openapi.headerParameter.name,
      openapi.headerParameter.required ?? true,
    );
  }
  for (const [statusText, declared] of Object.entries(openapi?.responses ?? {})) {
    const status = Number(statusText);
    const normalized =
      typeof declared === "object" && declared !== null && "schema" in declared
        ? (declared as {
            description?: string;
            headers?: Endpoint["responseHeaders"];
            schema: unknown;
          })
        : { schema: declared };
    addPart(parts, status, {
      contentType: "application/json",
      description: normalized.description ?? statusDescription(status),
      ...(normalized.headers === undefined ? {} : { headers: declaredHeaders(normalized.headers) }),
      schema: schemaToJsonSchema(
        normalized.schema as never,
        `its requirement "${requirement.name}" error schema for status ${status}`,
        context,
      ),
    });
  }
}

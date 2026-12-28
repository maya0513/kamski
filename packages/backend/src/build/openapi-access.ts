import { isRawOutput } from "@kamski-js/core";
import type { Requirement } from "../endpoints/endpoint-options.ts";
import { schemaToJsonSchema, type JsonSchema } from "./openapi-schema.ts";

export interface OpenApiHeader {
  description?: string | undefined;
  required: boolean;
  schema: JsonSchema;
}

export interface DeclaredResponsePart {
  contentType?: string | undefined;
  description: string;
  headers?: Record<string, OpenApiHeader> | undefined;
  schema?: JsonSchema | undefined;
}

const STATUS_DESCRIPTIONS: Record<number, string> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  203: "Non-authoritative information",
  204: "No content",
  206: "Partial content",
  207: "Multi-status",
  208: "Already reported",
  226: "IM used",
  301: "Moved permanently",
  302: "Found",
  303: "See other",
  304: "Not modified",
  307: "Temporary redirect",
  308: "Permanent redirect",
  400: "Bad request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not found",
  405: "Method not allowed",
  409: "Conflict",
  410: "Gone",
  412: "Precondition failed",
  413: "Payload too large",
  415: "Unsupported media type",
  422: "Unprocessable content",
  428: "Precondition required",
  429: "Too many requests",
  500: "Internal server error",
  503: "Service unavailable",
};

export function statusDescription(status: number): string {
  return STATUS_DESCRIPTIONS[status] ?? `Status ${status}`;
}

export function addPart(
  parts: Map<number, DeclaredResponsePart[]>,
  status: number,
  part: DeclaredResponsePart,
): void {
  const existing = parts.get(status);
  if (existing === undefined) {
    parts.set(status, [part]);
  } else {
    existing.push(part);
  }
}

function mergeDescription(status: number, parts: DeclaredResponsePart[]): string {
  const generic = new Set([statusDescription(status), "Validation failed"]);
  const descriptions: string[] = [];
  for (const part of parts) {
    if (!generic.has(part.description) && !descriptions.includes(part.description)) {
      descriptions.push(part.description);
    }
  }
  return descriptions.length > 0
    ? descriptions.join("; ")
    : (parts[0]?.description ?? statusDescription(status));
}

function mergeHeaders(parts: DeclaredResponsePart[]): Record<string, OpenApiHeader> | undefined {
  const names = new Set<string>();
  for (const part of parts) {
    for (const name of Object.keys(part.headers ?? {})) {
      names.add(name);
    }
  }
  if (names.size === 0) {
    return undefined;
  }
  const headers: Record<string, OpenApiHeader> = {};
  for (const name of [...names].toSorted()) {
    const present = parts
      .map((part) => part.headers?.[name])
      .filter((header) => header !== undefined);
    const first = present[0] as OpenApiHeader;
    headers[name] = {
      ...(first.description === undefined ? {} : { description: first.description }),
      required: present.length === parts.length && present.every((header) => header.required),
      schema: first.schema,
    };
  }
  return headers;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

function mergeContent(
  parts: DeclaredResponsePart[],
): Record<string, { schema?: JsonSchema | undefined }> | undefined {
  const byType = new Map<string, JsonSchema[]>();
  for (const part of parts) {
    if (part.contentType === undefined) {
      continue;
    }
    const schemas = byType.get(part.contentType) ?? [];
    if (
      part.schema !== undefined &&
      !schemas.some((schema) => canonical(schema) === canonical(part.schema))
    ) {
      schemas.push(part.schema);
    }
    byType.set(part.contentType, schemas);
  }
  if (byType.size === 0) {
    return undefined;
  }
  const content: Record<string, { schema?: JsonSchema | undefined }> = {};
  for (const [contentType, schemas] of byType) {
    content[contentType] =
      schemas.length === 0
        ? {}
        : { schema: schemas.length === 1 ? schemas[0] : { anyOf: schemas } };
  }
  return content;
}

export function responsesFromParts(
  parts: Map<number, DeclaredResponsePart[]>,
): Record<string, Record<string, unknown>> {
  const responses: Record<string, Record<string, unknown>> = {};
  for (const status of [...parts.keys()].toSorted((a, b) => a - b)) {
    const statusParts = parts.get(status) as DeclaredResponsePart[];
    const response: Record<string, unknown> = {
      description: mergeDescription(status, statusParts),
    };
    const content = mergeContent(statusParts);
    if (content !== undefined) {
      response.content = content;
    }
    const headers = mergeHeaders(statusParts);
    if (headers !== undefined) {
      response.headers = headers;
    }
    responses[String(status)] = response;
  }
  return responses;
}

export function openApiResponseHeaders(
  headers: Record<string, { description?: string | undefined; required: boolean }> | undefined,
): Record<string, OpenApiHeader> | undefined {
  const entries = Object.entries(headers ?? {});
  if (entries.length === 0) {
    return undefined;
  }
  const result: Record<string, OpenApiHeader> = {};
  for (const [name, declaration] of entries) {
    result[name] = {
      ...(declaration.description === undefined ? {} : { description: declaration.description }),
      required: declaration.required,
      schema: { type: "string" },
    };
  }
  return result;
}

export interface AccessDescription {
  csrfHeaders: string[];
  descriptions: string[];
  headerParameters: { description?: string | undefined; name: string; required: boolean }[];
  parts: Map<number, DeclaredResponsePart[]>;
  securitySchemes: { name: string; scheme: Record<string, unknown> }[];
  sessionCookies: string[];
}

export function emptyAccess(): AccessDescription {
  return {
    csrfHeaders: [],
    descriptions: [],
    headerParameters: [],
    parts: new Map(),
    securitySchemes: [],
    sessionCookies: [],
  };
}

export function declaredResponseParts(args: {
  context: string;
  responses: Record<
    number,
    | {
        description?: string | undefined;
        headers?: Record<string, { description?: string | undefined; required: boolean }>;
        schema: unknown;
      }
    | unknown
  >;
  subject: string;
}): Map<number, DeclaredResponsePart[]> {
  const parts = new Map<number, DeclaredResponsePart[]>();
  for (const [statusText, declared] of Object.entries(args.responses)) {
    const status = Number(statusText);
    const normalized =
      typeof declared === "object" && declared !== null && "schema" in declared
        ? (declared as {
            description?: string | undefined;
            headers?: Record<string, { description?: string | undefined; required: boolean }>;
            schema: unknown;
          })
        : { schema: declared };
    const headers = openApiResponseHeaders(normalized.headers);
    if (isRawOutput(normalized.schema)) {
      for (const contentType of normalized.schema.contentTypes) {
        addPart(parts, status, {
          contentType,
          description: normalized.description ?? statusDescription(status),
          ...(headers === undefined ? {} : { headers }),
        });
      }
    } else {
      addPart(parts, status, {
        contentType: "application/json",
        description: normalized.description ?? statusDescription(status),
        ...(headers === undefined ? {} : { headers }),
        schema: schemaToJsonSchema(
          normalized.schema as never,
          `its ${args.subject} schema for status ${status}`,
          args.context,
        ),
      });
    }
  }
  return parts;
}

export function accessDescription(
  requirements: readonly Requirement[],
  context: string,
): AccessDescription {
  const access = emptyAccess();
  for (const requirement of requirements) {
    if (
      requirement.kamskiKind === "session" &&
      requirement.kamskiCookieName !== undefined &&
      !access.sessionCookies.includes(requirement.kamskiCookieName)
    ) {
      access.sessionCookies.push(requirement.kamskiCookieName);
      addPart(access.parts, 401, {
        contentType: "application/json",
        description: "Unauthorized",
        schema: {
          properties: { error: { const: "unauthorized" } },
          required: ["error"],
          type: "object",
        },
      });
    }
    if (
      requirement.kamskiKind === "csrf" &&
      requirement.kamskiHeaderName !== undefined &&
      !access.csrfHeaders.some(
        (name) => name.toLowerCase() === requirement.kamskiHeaderName?.toLowerCase(),
      )
    ) {
      access.csrfHeaders.push(requirement.kamskiHeaderName);
      addPart(access.parts, 403, {
        contentType: "application/json",
        description: "CSRF verification failed",
        schema: {
          properties: { error: { const: "csrf_failed" } },
          required: ["error"],
          type: "object",
        },
      });
    }
    const { openapi } = requirement;
    if (openapi?.description !== undefined) {
      access.descriptions.push(openapi.description);
    }
    if (openapi?.securityScheme !== undefined) {
      access.securitySchemes.push({
        name: openapi.securityScheme.name,
        scheme: openapi.securityScheme.scheme,
      });
    }
    if (openapi?.headerParameter !== undefined) {
      access.headerParameters.push({
        ...(openapi.headerParameter.description === undefined
          ? {}
          : { description: openapi.headerParameter.description }),
        name: openapi.headerParameter.name,
        required: openapi.headerParameter.required ?? true,
      });
    }
    if (openapi?.responses !== undefined) {
      const parts = declaredResponseParts({
        context,
        responses: openapi.responses as never,
        subject: `requirement "${requirement.name}" error`,
      });
      for (const [status, statusParts] of parts) {
        for (const part of statusParts) {
          addPart(access.parts, status, part);
        }
      }
    }
  }
  return access;
}

export function headerParametersOf(
  access: AccessDescription,
  declared: Record<string, unknown>[],
): Record<string, unknown>[] {
  const parameters = declared.map((parameter) => ({ ...parameter }));
  const merge = (name: string, required: boolean, description?: string): void => {
    const existing = parameters.find(
      (parameter) =>
        parameter.in === "header" && String(parameter.name).toLowerCase() === name.toLowerCase(),
    );
    if (existing !== undefined) {
      existing.required = existing.required === true || required;
      if (description !== undefined && existing.description === undefined) {
        existing.description = description;
      }
      return;
    }
    parameters.push({
      ...(description === undefined ? {} : { description }),
      in: "header",
      name: name.toLowerCase(),
      required,
      schema: { type: "string" },
    });
  };
  for (const header of access.headerParameters) {
    merge(header.name, header.required, header.description);
  }
  for (const name of access.csrfHeaders) {
    merge(name, true);
  }
  return parameters;
}

import { DECLARED_ERROR_HEADER } from "@kamski-js/core";
import {
  normalizedResponseHeaders,
  type NormalizedResponseHeaders,
} from "../endpoints/declaration-checks-headers.ts";
import { isRawOutput } from "../endpoints/endpoint.ts";
import type { DeclaredResponses, Requirement } from "../endpoints/requirements.ts";
import { schemaToJsonSchema, type JsonSchema } from "./openapi-schema.ts";

export interface OpenApiResponseHeader {
  description?: string;
  required: boolean;
  schema: JsonSchema;
}

export type DeclaredResponsePart = {
  description: string;
  headers?: Record<string, OpenApiResponseHeader>;
} & ({ contentType: string; schema: JsonSchema } | { contentType?: never; schema?: never });

export function openApiResponseHeaders(
  normalized: NormalizedResponseHeaders,
): Record<string, OpenApiResponseHeader> | undefined {
  const headers: Record<string, OpenApiResponseHeader> = Object.create(null) as Record<
    string,
    OpenApiResponseHeader
  >;
  for (const [name, header] of Object.entries(normalized)) {
    headers[name] = {
      ...(header.description === undefined ? {} : { description: header.description }),
      required: header.required,
      schema: { type: "string" },
    };
  }
  return Object.keys(headers).length === 0 ? undefined : headers;
}

export interface AccessDescription {
  csrfHeaders: string[];
  descriptions: string[];
  headerParameters: { name: string; required: boolean }[];
  requirementNames: { name: string; description?: string }[];
  responseParts: Map<number, DeclaredResponsePart[]>;
  securitySchemes: { name: string; scheme: Record<string, unknown> }[];
  sessionCookies: string[];
}

const STATUS_DESCRIPTIONS: Record<number, string> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No content",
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

export function declaredResponseParts(args: {
  context: string;
  marked?: boolean;
  responses: DeclaredResponses | undefined;
  subject: string;
}): Map<number, DeclaredResponsePart[]> {
  const { context, marked = false, responses, subject } = args;
  const parts = new Map<number, DeclaredResponsePart[]>();
  for (const [statusText, declared] of Object.entries(responses ?? {})) {
    const status = Number(statusText),
      unwrapped = "schema" in declared ? declared.schema : declared,
      description = "schema" in declared ? declared.description : statusDescription(status),
      headers = {
        ...openApiResponseHeaders(
          normalizedResponseHeaders("schema" in declared ? declared.headers : undefined),
        ),
        ...(marked
          ? {
              [DECLARED_ERROR_HEADER]: {
                description: "Marks a response produced from the declared error shape.",
                required: true,
                schema: { const: "1", type: "string" },
              },
            }
          : {}),
      },
      declaredParts: DeclaredResponsePart[] = isRawOutput(unwrapped)
        ? unwrapped.contentTypes.map((contentType) => ({
            contentType,
            description,
            headers,
            schema: {},
          }))
        : [
            {
              contentType: "application/json",
              description,
              headers,
              schema: schemaToJsonSchema(
                unwrapped,
                `its ${subject} schema for status ${status}`,
                context,
              ),
            },
          ];
    parts.set(status, declaredParts);
  }
  return parts;
}

export function mergeResponseParts(
  into: Map<number, DeclaredResponsePart[]>,
  from: Map<number, DeclaredResponsePart[]>,
): void {
  for (const [status, parts] of from) {
    const existing = into.get(status);
    if (existing === undefined) {
      into.set(status, [...parts]);
    } else {
      existing.push(...parts);
    }
  }
}

export function accessDescription(
  requires: readonly Requirement<unknown, unknown>[],
  context: string,
): AccessDescription {
  const access = emptyAccess();
  for (const req of requires) {
    access.requirementNames.push({
      name: req.name,
      ...(req.openapi?.description === undefined ? {} : { description: req.openapi.description }),
    });
    if (req.openapi?.description !== undefined) {
      access.descriptions.push(req.openapi.description);
    }
    if (req.openapi?.securityScheme !== undefined) {
      access.securitySchemes.push({
        name: req.openapi.securityScheme.name,
        scheme: { ...req.openapi.securityScheme.scheme },
      });
    }
    if (req.openapi?.headerParameter !== undefined) {
      access.headerParameters.push({
        name: req.openapi.headerParameter.name,
        required: req.openapi.headerParameter.required ?? true,
      });
    }
    mergeResponseParts(
      access.responseParts,
      declaredResponseParts({
        context,
        responses: req.openapi?.responses,
        subject: `requirement "${req.name}" error`,
      }),
    );
    if (req.kamskiKind === "session") {
      const cookieName = req.kamskiCookieName;
      if (cookieName === undefined) {
        throw new TypeError(
          `${context} declares a session requirement without a cookie name: OpenAPI generation reads the cookie name from the requirement declaration`,
        );
      }
      if (!access.sessionCookies.includes(cookieName)) {
        access.sessionCookies.push(cookieName);
      }
    } else if (req.kamskiKind === "csrf") {
      const headerName = req.kamskiHeaderName;
      if (headerName === undefined) {
        throw new TypeError(
          `${context} declares a CSRF requirement without a header name: OpenAPI generation reads the header name from the requirement declaration`,
        );
      }
      if (!access.csrfHeaders.includes(headerName)) {
        access.csrfHeaders.push(headerName);
      }
    }
  }
  return access;
}

export function emptyAccess(): AccessDescription {
  return {
    csrfHeaders: [],
    descriptions: [],
    headerParameters: [],
    requirementNames: [],
    responseParts: new Map(),
    securitySchemes: [],
    sessionCookies: [],
  };
}

export function headerParametersOf(
  access: AccessDescription,
  declared: readonly Record<string, unknown>[] = [],
): Record<string, unknown>[] {
  const byName = new Map<string, Record<string, unknown>>();
  for (const parameter of declared) {
    byName.set(String(parameter.name).toLowerCase(), parameter);
  }
  const requiredByName = new Map<string, boolean>();
  for (const name of access.csrfHeaders) {
    requiredByName.set(name.toLowerCase(), true);
  }
  for (const header of access.headerParameters) {
    const lower = header.name.toLowerCase();
    requiredByName.set(lower, (requiredByName.get(lower) ?? false) || header.required);
  }
  for (const [lower, required] of requiredByName) {
    const existing = byName.get(lower);
    if (existing === undefined) {
      byName.set(lower, { in: "header", name: lower, required, schema: { type: "string" } });
    } else if (required) {
      byName.set(lower, { ...existing, required: true });
    }
  }
  return [...byName.values()];
}

export function addResponsePart(args: {
  parts: Map<number, DeclaredResponsePart[]>;
  status: number;
  description: string;
  schema: JsonSchema;
}): void {
  const { parts, status, description, schema } = args;
  mergeResponseParts(
    parts,
    new Map([[status, [{ contentType: "application/json", description, schema }]]]),
  );
}

function singlePartResponse(part: DeclaredResponsePart): Record<string, unknown> {
  const content: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (part.contentType !== undefined) {
    content[part.contentType] =
      Object.keys(part.schema).length === 0 ? {} : { schema: part.schema };
  }
  const headers: Record<string, OpenApiResponseHeader> = Object.create(null) as Record<
    string,
    OpenApiResponseHeader
  >;
  Object.assign(headers, part.headers);
  return {
    ...(Object.keys(content).length === 0 ? {} : { content }),
    description: part.description,
    ...(Object.keys(headers).length === 0 ? {} : { headers }),
  };
}

function mergedPartContent(declared: DeclaredResponsePart[]): Record<string, unknown> {
  const byContentType = new Map<string, { keys: Set<string>; schemas: JsonSchema[] }>();
  for (const part of declared) {
    if (part.contentType !== undefined) {
      let group = byContentType.get(part.contentType);
      if (group === undefined) {
        group = { keys: new Set(), schemas: [] };
        byContentType.set(part.contentType, group);
      }
      const key = JSON.stringify(part.schema);
      if (!group.keys.has(key)) {
        group.keys.add(key);
        group.schemas.push(part.schema);
      }
    }
  }
  const content: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [contentType, group] of byContentType) {
    const only = group.schemas.length === 1 ? group.schemas[0] : undefined;
    content[contentType] =
      only !== undefined && Object.keys(only).length === 0
        ? {}
        : { schema: only ?? { anyOf: group.schemas } };
  }
  return content;
}

function mergedPartResponse(declared: DeclaredResponsePart[]): Record<string, unknown> {
  const descriptions = [...new Set(declared.map((part) => part.description))],
    content = mergedPartContent(declared);
  const headers: Record<string, OpenApiResponseHeader> = Object.create(null) as Record<
      string,
      OpenApiResponseHeader
    >,
    headerCounts = new Map<string, number>();
  for (const part of declared) {
    for (const [name, header] of Object.entries(part.headers ?? {})) {
      headerCounts.set(name, (headerCounts.get(name) ?? 0) + 1);
      const existing = headers[name];
      headers[name] =
        existing === undefined
          ? header
          : { ...existing, required: existing.required && header.required };
    }
  }
  for (const [name, header] of Object.entries(headers)) {
    if (headerCounts.get(name) !== declared.length) {
      headers[name] = { ...header, required: false };
    }
  }
  return {
    ...(Object.keys(content).length === 0 ? {} : { content }),
    description: descriptions.join("; "),
    ...(Object.keys(headers).length === 0 ? {} : { headers }),
  };
}

export function responsesFromParts(
  parts: Map<number, DeclaredResponsePart[]>,
): Record<string, unknown> {
  const responses: Record<string, unknown> = {};
  for (const [status, declared] of [...parts.entries()].toSorted((a, b) => a[0] - b[0])) {
    const onlyPart = declared.length === 1 ? declared[0] : undefined;
    responses[String(status)] =
      onlyPart === undefined ? mergedPartResponse(declared) : singlePartResponse(onlyPart);
  }
  return responses;
}

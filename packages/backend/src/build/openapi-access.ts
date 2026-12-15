import { DECLARED_ERROR_HEADER } from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";
import {
  normalizedResponseHeaders,
  type NormalizedResponseHeaders,
} from "../endpoints/declaration-checks.ts";
import { isRawOutput, type RawOutput } from "../endpoints/endpoint.ts";
import type { Requirement, ResponseHeadersDeclaration } from "../endpoints/requirements.ts";
import { schemaToJsonSchema, type JsonSchema } from "./openapi-schema.ts";

export interface OpenApiResponseHeader {
  description?: string;
  required: boolean;
  schema: JsonSchema;
}

export interface DeclaredResponsePart {
  contentType: string;
  description: string;
  headers?: Record<string, OpenApiResponseHeader>;
  schema: JsonSchema;
}

export function openApiResponseHeaders(
  normalized: NormalizedResponseHeaders,
): Record<string, OpenApiResponseHeader> | undefined {
  const headers: Record<string, OpenApiResponseHeader> = {};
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
  responses:
    | Readonly<
        Record<
          number,
          | Schema<unknown>
          | RawOutput
          | {
              schema: Schema<unknown> | RawOutput;
              description: string;
              headers?: ResponseHeadersDeclaration;
            }
        >
      >
    | undefined;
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
  const access: AccessDescription = {
    csrfHeaders: [],
    descriptions: [],
    headerParameters: [],
    requirementNames: [],
    responseParts: new Map(),
    securitySchemes: [],
    sessionCookies: [],
  };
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
        throw new Error(
          `${context} declares a session requirement without a cookie name: OpenAPI generation reads the cookie name from the requirement declaration`,
        );
      }
      if (!access.sessionCookies.includes(cookieName)) {
        access.sessionCookies.push(cookieName);
      }
    } else if (req.kamskiKind === "csrf") {
      const headerName = req.kamskiHeaderName;
      if (headerName === undefined) {
        throw new Error(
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

export function responsesFromParts(
  parts: Map<number, DeclaredResponsePart[]>,
): Record<string, unknown> {
  const responses: Record<string, unknown> = {};
  for (const [status, declared] of [...parts.entries()].toSorted((a, b) => a[0] - b[0])) {
    const descriptions = [...new Set(declared.map((part) => part.description))],
      byContentType = new Map<string, JsonSchema[]>();
    for (const part of declared) {
      const schemas = byContentType.get(part.contentType) ?? [];
      if (!schemas.some((schema) => JSON.stringify(schema) === JSON.stringify(part.schema))) {
        schemas.push(part.schema);
      }
      byContentType.set(part.contentType, schemas);
    }
    const content: Record<string, unknown> = {};
    for (const [contentType, schemas] of byContentType) {
      const only = schemas.length === 1 ? schemas[0] : undefined;
      content[contentType] =
        only !== undefined && Object.keys(only).length === 0
          ? {}
          : { schema: only ?? { anyOf: schemas } };
    }
    const headers: Record<string, OpenApiResponseHeader> = {},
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
    responses[String(status)] = {
      content,
      description: descriptions.join("; "),
      ...(Object.keys(headers).length === 0 ? {} : { headers }),
    };
  }
  return responses;
}

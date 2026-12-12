import type { RouteEntry } from "../endpoints/route-entry.ts";
import {
  isMultipartBody,
  isRawOutput,
  isSseOutput,
  type RawOutput,
  type SseOutput,
} from "../endpoints/endpoint.ts";
import { endpointContext, undescribedSchemaMessage } from "../endpoints/declaration-checks.ts";
import type { Requirement } from "../endpoints/requirements.ts";
import type { Schema, SchemaDescription } from "../validation/schema.ts";

export type JsonSchema = Record<string, unknown>;

export function schemaToJsonSchema(
  schema: Schema<unknown>,
  subject = "the schema",
  context = "OpenAPI generation",
): JsonSchema {
  if (schema.description === undefined) {
    throw new Error(undescribedSchemaMessage(subject, context));
  }
  return descriptionToJsonSchema(schema.description);
}

function stringToJsonSchema(
  description: Extract<SchemaDescription, { kind: "string" }>,
): JsonSchema {
  return {
    type: "string",
    ...(description.minLength === undefined ? {} : { minLength: description.minLength }),
    ...(description.maxLength === undefined ? {} : { maxLength: description.maxLength }),
    ...(description.pattern === undefined ? {} : { pattern: description.pattern }),
  };
}

function objectToJsonSchema(
  description: Extract<SchemaDescription, { kind: "object" }>,
): JsonSchema {
  const properties: Record<string, JsonSchema> = {},
    required: string[] = [];
  for (const [key, sub] of Object.entries(description.shape)) {
    properties[key] = descriptionToJsonSchema(sub);
    if (sub.kind !== "optional") {
      required.push(key);
    }
  }
  return {
    properties,
    ...(required.length === 0 ? {} : { required }),
    type: "object",
  };
}

function descriptionToJsonSchema(description: SchemaDescription): JsonSchema {
  switch (description.kind) {
    case "string": {
      return stringToJsonSchema(description);
    }
    case "number": {
      return {
        type: description.int === true ? "integer" : "number",
        ...(description.min === undefined ? {} : { minimum: description.min }),
        ...(description.max === undefined ? {} : { maximum: description.max }),
      };
    }
    case "coerce-number": {
      return { type: "string" };
    }
    case "coerce-boolean": {
      return { type: "string" };
    }
    case "boolean": {
      return { type: "boolean" };
    }
    case "null": {
      return { type: "null" };
    }
    case "literal": {
      return { const: description.value };
    }
    case "file": {
      return { format: "binary", type: "string" };
    }
    case "reference": {
      return { type: "string" };
    }
    case "optional": {
      return descriptionToJsonSchema(description.inner);
    }
    case "array": {
      return { items: descriptionToJsonSchema(description.item), type: "array" };
    }
    case "object": {
      return objectToJsonSchema(description);
    }
    case "union": {
      return { anyOf: description.options.map((option) => descriptionToJsonSchema(option)) };
    }
  }
}

function parametersFrom(
  schema: Schema<unknown> | undefined,
  where: "path" | "query",
  context: string,
): Record<string, unknown>[] {
  if (schema === undefined) {
    return [];
  }
  if (schema.description === undefined) {
    throw new Error(
      undescribedSchemaMessage(
        where === "path" ? "its params schema" : "its query schema",
        context,
      ),
    );
  }
  if (schema.description.kind !== "object") {
    throw new Error(`${context} must declare an object schema for ${where} parameters`);
  }
  return Object.entries(schema.description.shape).map(([name, sub]) => ({
    in: where,
    name,
    required: sub.kind !== "optional",
    schema: descriptionToJsonSchema(sub),
  }));
}

const VALIDATION_ERROR_SCHEMA: JsonSchema = {
  properties: {
    error: { const: "validation_failed" },
    issues: {
      items: {
        properties: {
          code: { type: "string" },
          message: { type: "string" },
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

function errorResponse(description: string, schema: JsonSchema): Record<string, unknown> {
  return {
    content: { "application/json": { schema } },
    description,
  };
}

function sseEventsSchema(output: SseOutput, context: string): JsonSchema {
  return {
    oneOf: Object.entries(output.events).map(([name, schema]) => ({
      properties: {
        data: schemaToJsonSchema(schema, `its sse event "${name}" schema`, context),
        event: { const: name },
      },
      required: ["data", "event"],
      type: "object",
    })),
  };
}

function okResponse(
  output: Schema<unknown> | RawOutput | SseOutput,
  context: string,
): Record<string, unknown> {
  if (isSseOutput(output)) {
    return {
      content: { "text/event-stream": { schema: sseEventsSchema(output, context) } },
      description: "OK",
    };
  }
  if (isRawOutput(output)) {
    return { content: { [output.contentType]: {} }, description: "OK" };
  }
  return {
    content: {
      "application/json": { schema: schemaToJsonSchema(output, "its output schema", context) },
    },
    description: "OK",
  };
}

interface AccessDescription {
  csrfHeaders: string[];
  sessionCookies: string[];
}

function accessDescription(
  requires: readonly Requirement<unknown, unknown>[],
  context: string,
): AccessDescription {
  const csrfHeaders: string[] = [],
    sessionCookies: string[] = [];
  for (const req of requires) {
    if (req.kamskiKind === "session") {
      const cookieName = req.kamskiCookieName;
      if (cookieName === undefined) {
        throw new Error(
          `${context} declares a session requirement without a cookie name: OpenAPI generation reads the cookie name from the requirement declaration`,
        );
      }
      if (!sessionCookies.includes(cookieName)) {
        sessionCookies.push(cookieName);
      }
    } else if (req.kamskiKind === "csrf") {
      const headerName = req.kamskiHeaderName;
      if (headerName === undefined) {
        throw new Error(
          `${context} declares a CSRF requirement without a header name: OpenAPI generation reads the header name from the requirement declaration`,
        );
      }
      if (!csrfHeaders.includes(headerName)) {
        csrfHeaders.push(headerName);
      }
    }
  }
  return { csrfHeaders, sessionCookies };
}

export interface OpenApiOptions {
  title: string;
  version: string;
}

export function generateOpenApi(
  routes: readonly RouteEntry[],
  options: OpenApiOptions,
): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {},
    securitySchemes: Record<string, Record<string, unknown>> = {},
    schemeNameByCookie = new Map<string, string>();
  for (const entry of routes) {
    const { endpoint } = entry;
    const pathKey = entry.path.replaceAll(/\[(?:\.\.\.)?(?<name>[^\]]+)\]/gu, "{$<name>}");
    const context = endpointContext(entry.method, entry.path),
      access: AccessDescription =
        endpoint.access.kind === "required"
          ? accessDescription(endpoint.access.requires, context)
          : { csrfHeaders: [], sessionCookies: [] },
      parameters = [
        ...parametersFrom(endpoint.input.params, "path", context),
        ...parametersFrom(endpoint.input.query, "query", context),
        ...access.csrfHeaders.map((name) => ({
          in: "header",
          name,
          required: true,
          schema: { type: "string" },
        })),
      ];
    const operation: Record<string, unknown> = {};
    if (parameters.length > 0) {
      operation.parameters = parameters;
    }
    const { body } = endpoint.input;
    if (body !== undefined) {
      const multipart = isMultipartBody(body),
        media = multipart ? "multipart/form-data" : "application/json",
        schema = schemaToJsonSchema(
          multipart ? body.schema : body,
          multipart ? "its multipart body schema" : "its JSON body schema",
          context,
        );
      operation.requestBody = { content: { [media]: { schema } }, required: true };
    }
    if (access.sessionCookies.length > 0) {
      const security: Record<string, string[]> = {};
      for (const cookieName of access.sessionCookies) {
        let schemeName = schemeNameByCookie.get(cookieName);
        if (schemeName === undefined) {
          schemeName =
            schemeNameByCookie.size === 0
              ? "sessionCookie"
              : `sessionCookie${schemeNameByCookie.size + 1}`;
          schemeNameByCookie.set(cookieName, schemeName);
          securitySchemes[schemeName] = { in: "cookie", name: cookieName, type: "apiKey" };
        }
        security[schemeName] = [];
      }
      operation.security = [security];
    }
    const responses: Record<string, unknown> = {
      "200": okResponse(endpoint.output, context),
    };
    if (
      endpoint.input.params !== undefined ||
      endpoint.input.query !== undefined ||
      body !== undefined
    ) {
      responses["400"] = errorResponse("Validation failed", VALIDATION_ERROR_SCHEMA);
    }
    if (access.sessionCookies.length > 0) {
      responses["401"] = errorResponse("Unauthorized", UNAUTHORIZED_SCHEMA);
    }
    if (access.csrfHeaders.length > 0) {
      responses["403"] = errorResponse("CSRF verification failed", CSRF_FAILED_SCHEMA);
    }
    responses["404"] = errorResponse("Not found", NOT_FOUND_SCHEMA);
    if (body !== undefined) {
      responses["413"] = errorResponse("Payload too large", PAYLOAD_TOO_LARGE_SCHEMA);
      responses["415"] = errorResponse("Unsupported media type", UNSUPPORTED_MEDIA_TYPE_SCHEMA);
    }
    responses["500"] = errorResponse("Internal server error", INTERNAL_ERROR_SCHEMA);
    operation.responses = responses;
    let item = paths[pathKey];
    if (item === undefined) {
      item = {};
      paths[pathKey] = item;
    }
    item[entry.method.toLowerCase()] = operation;
  }
  return {
    ...(schemeNameByCookie.size === 0 ? {} : { components: { securitySchemes } }),
    info: { title: options.title, version: options.version },
    openapi: "3.1.0",
    paths,
  };
}

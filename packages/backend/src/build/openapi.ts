import type { RouteEntry } from "../endpoints/dispatch.ts";
import {
  isMultipartBody,
  isRawOutput,
  isSseOutput,
  type RawOutput,
  type SseOutput,
} from "../endpoints/endpoint.ts";
import type { Schema, SchemaDescription } from "../validation/schema.ts";

export type JsonSchema = Record<string, unknown>;

export function schemaToJsonSchema(schema: Schema<unknown>): JsonSchema {
  if (schema.description === undefined) {
    throw new Error(
      "OpenAPI generation requires every schema to carry a description; a hand-written schema without one cannot be converted",
    );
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
): Record<string, unknown>[] {
  if (schema === undefined) {
    return [];
  }
  if (schema.description === undefined) {
    throw new Error(
      "OpenAPI generation requires every schema to carry a description; a hand-written schema without one cannot be converted",
    );
  }
  if (schema.description.kind !== "object") {
    throw new Error(`OpenAPI generation requires an object schema for ${where} parameters`);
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

function sseEventsSchema(output: SseOutput): JsonSchema {
  return {
    oneOf: Object.entries(output.events).map(([name, schema]) => ({
      properties: {
        data: schemaToJsonSchema(schema),
        event: { const: name },
      },
      required: ["data", "event"],
      type: "object",
    })),
  };
}

function okResponse(output: Schema<unknown> | RawOutput | SseOutput): Record<string, unknown> {
  if (isSseOutput(output)) {
    return {
      content: { "text/event-stream": { schema: sseEventsSchema(output) } },
      description: "OK",
    };
  }
  if (isRawOutput(output)) {
    return { content: { [output.contentType]: {} }, description: "OK" };
  }
  return {
    content: { "application/json": { schema: schemaToJsonSchema(output) } },
    description: "OK",
  };
}

export interface OpenApiOptions {
  title: string;
  version: string;
}

export function generateOpenApi(
  routes: readonly RouteEntry[],
  options: OpenApiOptions,
): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const entry of routes) {
    const { endpoint } = entry;
    const pathKey = entry.path
      .replaceAll(/\[\.\.\.(?<name>[^\]]+)\]/gu, "{$<name>}")
      .replaceAll(/\[(?<name>[^\]]+)\]/gu, "{$<name>}");
    const parameters = [
      ...parametersFrom(endpoint.input.params, "path"),
      ...parametersFrom(endpoint.input.query, "query"),
    ];
    const operation: Record<string, unknown> = {};
    if (parameters.length > 0) {
      operation.parameters = parameters;
    }
    const { body } = endpoint.input;
    if (body !== undefined) {
      const multipart = isMultipartBody(body),
        media = multipart ? "multipart/form-data" : "application/json",
        schema = schemaToJsonSchema(multipart ? body.schema : body);
      operation.requestBody = { content: { [media]: { schema } }, required: true };
    }
    operation.responses = {
      "200": okResponse(endpoint.output),
      "400": {
        content: { "application/json": { schema: VALIDATION_ERROR_SCHEMA } },
        description: "Validation failed",
      },
    };
    let item = paths[pathKey];
    if (item === undefined) {
      item = {};
      paths[pathKey] = item;
    }
    item[entry.method.toLowerCase()] = operation;
  }
  return { info: { title: options.title, version: options.version }, openapi: "3.1.0", paths };
}

import type { RouteEntry } from "../endpoints/route-entry.ts";
import {
  isMultipartBody,
  isRawOutput,
  isSseOutput,
  type RawOutput,
  type SseOutput,
} from "../endpoints/endpoint.ts";
import { endpointContext, undescribedSchemaMessage } from "../endpoints/declaration-checks.ts";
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
    const context = endpointContext(entry.method, entry.path),
      parameters = [
        ...parametersFrom(endpoint.input.params, "path", context),
        ...parametersFrom(endpoint.input.query, "query", context),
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
    operation.responses = {
      "200": okResponse(endpoint.output, context),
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

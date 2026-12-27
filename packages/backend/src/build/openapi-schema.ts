import { undescribedSchemaMessage } from "../endpoints/declaration-checks-schema.ts";
import type { Schema, SchemaDescription } from "@kamski-js/validation";

export type JsonSchema = Record<string, unknown>;

export function schemaToJsonSchema(
  schema: Schema<unknown>,
  subject = "the schema",
  context = "OpenAPI generation",
): JsonSchema {
  if (schema.description === undefined) {
    throw new TypeError(undescribedSchemaMessage(subject, context));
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
    ...(description.format === undefined ? {} : { format: description.format }),
  };
}

function objectToJsonSchema(
  description: Extract<SchemaDescription, { kind: "object" }>,
): JsonSchema {
  const properties: Record<string, JsonSchema> = Object.create(null) as Record<string, JsonSchema>,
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

function numberToJsonSchema(
  description: Extract<SchemaDescription, { kind: "number" | "coerce-number" }>,
): JsonSchema {
  return {
    type: description.int === true ? "integer" : "number",
    ...(description.min === undefined ? {} : { minimum: description.min }),
    ...(description.max === undefined ? {} : { maximum: description.max }),
  };
}

function fileToJsonSchema(description: Extract<SchemaDescription, { kind: "file" }>): JsonSchema {
  const details: string[] = [];
  if (description.maxSize !== undefined) {
    details.push(`at most ${description.maxSize} bytes`);
  }
  if (description.types !== undefined && description.types.length > 0) {
    details.push(`accepted types: ${description.types.join(", ")}`);
  }
  return {
    format: "binary",
    type: "string",
    ...(details.length === 0 ? {} : { description: `File, ${details.join("; ")}.` }),
  };
}

type DescriptionConverter<K extends SchemaDescription["kind"]> = (
  description: Extract<SchemaDescription, { kind: K }>,
) => JsonSchema;

const DESCRIPTION_CONVERTERS: {
  [K in SchemaDescription["kind"]]: DescriptionConverter<K>;
} = {
  array: (description) => ({
    items: descriptionToJsonSchema(description.item),
    type: "array",
    ...(description.minLength === undefined ? {} : { minItems: description.minLength }),
    ...(description.maxLength === undefined ? {} : { maxItems: description.maxLength }),
  }),
  boolean: () => ({ type: "boolean" }),
  "coerce-boolean": () => ({ type: "boolean" }),
  "coerce-number": numberToJsonSchema,
  file: fileToJsonSchema,
  literal: (description) => ({ const: description.value }),
  null: () => ({ type: "null" }),
  number: numberToJsonSchema,
  object: objectToJsonSchema,
  optional: (description) => descriptionToJsonSchema(description.inner),
  reference: (description) => ({
    description: `Reference to an entry of the "${description.collection}" collection.`,
    type: "string",
  }),
  string: stringToJsonSchema,
  union: (description) => ({
    anyOf: description.options.map((option) => descriptionToJsonSchema(option)),
  }),
};

function convertDescription<K extends SchemaDescription["kind"]>(
  kind: K,
  description: Extract<SchemaDescription, { kind: K }>,
): JsonSchema {
  return DESCRIPTION_CONVERTERS[kind](description);
}

function descriptionToJsonSchema(description: SchemaDescription): JsonSchema {
  return convertDescription(description.kind, description);
}

const NO_REST_NAMES: ReadonlySet<string> = new Set();

const REST_PARAMETER_DESCRIPTION =
  'Rest parameter: the value is the array of remaining path segments, written in the path as the segments joined by "/" with each segment percent-encoded. An empty array omits the segment entirely; the parameter stays required in this document because the declaration always supplies it.';

export function parametersFrom(
  schema: Schema<unknown> | undefined,
  where: "path" | "query" | "header",
  args: { context: string; restNames?: ReadonlySet<string> },
): Record<string, unknown>[] {
  const { context, restNames = NO_REST_NAMES } = args;
  if (schema === undefined) {
    return [];
  }
  if (schema.description === undefined) {
    throw new TypeError(
      undescribedSchemaMessage(`its ${where === "path" ? "params" : where} schema`, context),
    );
  }
  if (schema.description.kind !== "object") {
    throw new TypeError(`${context} must declare an object schema for ${where} parameters`);
  }
  return Object.entries(schema.description.shape).map(([name, sub]) => {
    const rest = restNames.has(name),
      parameter: Record<string, unknown> = {
        in: where,
        name,
        required: rest || sub.kind !== "optional",
        schema: descriptionToJsonSchema(sub),
      };
    if (rest) {
      parameter.description = REST_PARAMETER_DESCRIPTION;
      parameter["x-kamski-rest"] = true;
    }
    return parameter;
  });
}

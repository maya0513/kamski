import type { Schema, SchemaDescription } from "@kamski-js/validation";

export type JsonSchema = Record<string, unknown>;

export function descriptionToJsonSchema(description: SchemaDescription): JsonSchema {
  switch (description.kind) {
    case "string": {
      const schema: JsonSchema = { type: "string" };
      if (description.format !== undefined) {
        schema.format = description.format;
      }
      if (description.minLength !== undefined) {
        schema.minLength = description.minLength;
      }
      if (description.maxLength !== undefined) {
        schema.maxLength = description.maxLength;
      }
      if (description.pattern !== undefined) {
        schema.pattern = description.pattern;
      }
      return schema;
    }
    case "number":
    case "coerce-number": {
      const schema: JsonSchema = {
        type: description.int === true ? "integer" : "number",
      };
      if (description.min !== undefined) {
        schema.minimum = description.min;
      }
      if (description.max !== undefined) {
        schema.maximum = description.max;
      }
      return schema;
    }
    case "boolean":
    case "coerce-boolean": {
      return { type: "boolean" };
    }
    case "null": {
      return { type: "null" };
    }
    case "literal": {
      return { const: description.value };
    }
    case "array": {
      const schema: JsonSchema = {
        items: descriptionToJsonSchema(description.item),
        type: "array",
      };
      if (description.minLength !== undefined) {
        schema.minItems = description.minLength;
      }
      if (description.maxLength !== undefined) {
        schema.maxItems = description.maxLength;
      }
      return schema;
    }
    case "object": {
      const properties: Record<string, JsonSchema> = {};
      const required: string[] = [];
      for (const [name, field] of Object.entries(description.shape)) {
        Object.defineProperty(properties, name, {
          configurable: true,
          enumerable: true,
          value: descriptionToJsonSchema(field),
          writable: true,
        });
        if (field.kind !== "optional") {
          required.push(name);
        }
      }
      const schema: JsonSchema = {
        ...(description.strict === true ? { additionalProperties: false } : {}),
        properties,
        type: "object",
      };
      if (required.length > 0) {
        schema.required = required;
      }
      return schema;
    }
    case "optional": {
      return descriptionToJsonSchema(description.inner);
    }
    case "union": {
      return { anyOf: description.options.map((option) => descriptionToJsonSchema(option)) };
    }
    case "file": {
      const schema: JsonSchema = { format: "binary", type: "string" };
      const notes: string[] = [];
      if (description.maxSize !== undefined) {
        notes.push(`at most ${description.maxSize} bytes`);
      }
      if (description.types !== undefined && description.types.length > 0) {
        notes.push(`accepted types: ${description.types.join(", ")}`);
      }
      if (notes.length > 0) {
        schema.description = `File, ${notes.join("; ")}.`;
      }
      return schema;
    }
    case "reference": {
      return {
        description: `Reference to an entry of the "${description.collection}" collection.`,
        type: "string",
      };
    }
  }
}

export function schemaToJsonSchema(
  schema: Schema<unknown>,
  subject = "the schema",
  context = "OpenAPI generation",
): JsonSchema {
  const { description } = schema;
  if (description === undefined) {
    throw new Error(
      `${context} declares ${subject} without a description: build the schema with the v.* builders or pass a description to makeSchema`,
    );
  }
  return descriptionToJsonSchema(description);
}

export function errorBodySchema(code: string): JsonSchema {
  return {
    properties: { error: { const: code } },
    required: ["error"],
    type: "object",
  };
}

export function validationErrorSchema(): JsonSchema {
  return {
    properties: {
      error: { const: "validation_failed" },
      issues: {
        items: {
          properties: {
            code: { type: "string" },
            message: { type: "string" },
            params: {
              additionalProperties: {
                anyOf: [
                  { type: "string" },
                  { type: "number" },
                  { type: "boolean" },
                  { items: { type: "string" }, type: "array" },
                ],
              },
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
}

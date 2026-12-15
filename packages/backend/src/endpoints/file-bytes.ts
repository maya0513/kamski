import { isMultipartBody, type MultipartBody } from "@kamski-js/core";
import type { Schema, SchemaDescription } from "@kamski-js/validation";

function arrayFileBytes(description: Extract<SchemaDescription, { kind: "array" }>): number | null {
  const item = fileBytesOf(description.item);
  if (item === null || item === 0) {
    return item;
  }
  return description.maxLength === undefined ? null : item * description.maxLength;
}

function objectFileBytes(
  description: Extract<SchemaDescription, { kind: "object" }>,
): number | null {
  let total = 0;
  for (const field of Object.values(description.shape)) {
    const bytes = fileBytesOf(field);
    if (bytes === null) {
      return null;
    }
    total += bytes;
  }
  return total;
}

function unionFileBytes(description: Extract<SchemaDescription, { kind: "union" }>): number | null {
  let total: number | null = null;
  for (const option of description.options) {
    const bytes = fileBytesOf(option);
    if (bytes === null) {
      return null;
    }
    total = total === null ? bytes : Math.max(total, bytes);
  }
  return total;
}

type FileBytesConverter<K extends SchemaDescription["kind"]> = (
  description: Extract<SchemaDescription, { kind: K }>,
) => number | null;

const zeroFileBytes = (): number => 0;

const FILE_BYTES_CONVERTERS: {
  [K in SchemaDescription["kind"]]: FileBytesConverter<K>;
} = {
  array: arrayFileBytes,
  boolean: zeroFileBytes,
  "coerce-boolean": zeroFileBytes,
  "coerce-number": zeroFileBytes,
  file: (description) => description.maxSize ?? null,
  literal: zeroFileBytes,
  null: zeroFileBytes,
  number: zeroFileBytes,
  object: objectFileBytes,
  optional: (description) => fileBytesOf(description.inner),
  reference: zeroFileBytes,
  string: zeroFileBytes,
  union: unionFileBytes,
};

function convertFileBytes<K extends SchemaDescription["kind"]>(
  kind: K,
  description: Extract<SchemaDescription, { kind: K }>,
): number | null {
  return FILE_BYTES_CONVERTERS[kind](description);
}

function fileBytesOf(description: SchemaDescription): number | null {
  return convertFileBytes(description.kind, description);
}

export function declaredFileBytes(
  body: Schema<unknown> | MultipartBody<Schema<unknown>> | undefined,
): number | null {
  if (body === undefined) {
    return 0;
  }
  const schema = isMultipartBody(body) ? body.schema : body;
  return schema.description === undefined ? null : fileBytesOf(schema.description);
}

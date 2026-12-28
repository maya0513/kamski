import type { Schema, SchemaDescription } from "@kamski-js/validation";

export function descriptionContains(
  description: SchemaDescription,
  kinds: ReadonlySet<string>,
): boolean {
  if (kinds.has(description.kind)) {
    return true;
  }
  switch (description.kind) {
    case "array": {
      return descriptionContains(description.item, kinds);
    }
    case "object": {
      return Object.values(description.shape).some((field) => descriptionContains(field, kinds));
    }
    case "optional": {
      return descriptionContains(description.inner, kinds);
    }
    case "union": {
      return description.options.some((option) => descriptionContains(option, kinds));
    }
    default: {
      return false;
    }
  }
}

export function describedSchema(
  schema: Schema<unknown>,
  context: string,
  position: string,
): SchemaDescription {
  const { description } = schema;
  if (description === undefined) {
    throw new Error(
      `${context} declares its ${position} schema without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema`,
    );
  }
  return description;
}

const COERCE_KINDS = new Set(["coerce-boolean", "coerce-number"]);
const FILE_KINDS = new Set(["file"]);

export function assertNoCoerce(
  description: SchemaDescription,
  context: string,
  where: string,
): void {
  if (descriptionContains(description, COERCE_KINDS)) {
    throw new Error(
      `${context} uses v.coerce in ${where}: coercion belongs where the transport delivers strings (params, query, headers, and multipart or form bodies)`,
    );
  }
}

export function assertNoFile(
  description: SchemaDescription,
  context: string,
  position: string,
): void {
  if (descriptionContains(description, FILE_KINDS)) {
    throw new Error(
      `${context} declares v.file in ${position}: files arrive only in a multipart body`,
    );
  }
}

export function isStringLike(description: SchemaDescription): boolean {
  switch (description.kind) {
    case "string":
    case "coerce-boolean":
    case "coerce-number":
    case "reference": {
      return true;
    }
    case "literal": {
      return typeof description.value === "string";
    }
    case "optional": {
      return isStringLike(description.inner);
    }
    case "union": {
      return description.options.every((option) => isStringLike(option));
    }
    default: {
      return false;
    }
  }
}

export function unknownFieldOf(value: object, known: readonly string[]): string | undefined {
  const knownSet = new Set(known);
  return Object.keys(value).find((key) => !knownSet.has(key));
}

export function assertKnownFields(value: object, known: readonly string[], subject: string): void {
  const unknown = unknownFieldOf(value, known);
  if (unknown !== undefined) {
    throw new Error(
      `${subject} with an unknown field "${unknown}": known fields are ${known.join(", ")}`,
    );
  }
}

export function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

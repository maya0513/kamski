import type { Schema, SchemaDescription } from "@kamski-js/validation";

export function undescribedSchemaMessage(subject: string, context: string): string {
  return `${context} declares ${subject} without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema`;
}

export function describedSchema(
  subject: string,
  schema: Schema<unknown>,
  context: string,
): SchemaDescription {
  const { description } = schema;
  if (description === undefined) {
    throw new TypeError(undescribedSchemaMessage(subject, context));
  }
  return description;
}

function descriptionContains(
  description: SchemaDescription | undefined,
  kinds: ReadonlySet<string>,
): boolean {
  if (description === undefined) {
    return false;
  }
  if (kinds.has(description.kind)) {
    return true;
  }
  if (description.kind === "array") {
    return descriptionContains(description.item, kinds);
  }
  if (description.kind === "optional") {
    return descriptionContains(description.inner, kinds);
  }
  if (description.kind === "object") {
    return Object.values(description.shape).some((field) => descriptionContains(field, kinds));
  }
  if (description.kind === "union") {
    return description.options.some((option) => descriptionContains(option, kinds));
  }
  return false;
}

const COERCE_KINDS: ReadonlySet<string> = new Set(["coerce-boolean", "coerce-number"]);

const FILE_KINDS: ReadonlySet<string> = new Set(["file"]);

export function assertCoercePlacement(
  where: "body" | "output",
  description: SchemaDescription,
  context: string,
): void {
  if (!descriptionContains(description, COERCE_KINDS)) {
    return;
  }
  if (where === "body") {
    throw new TypeError(
      `${context} uses v.coerce in a JSON body: v.coerce is only supported where the transport delivers strings (query, params, or a multipart body)`,
    );
  }
  throw new TypeError(
    `${context} uses v.coerce in output: v.coerce converts values that arrive as strings and has no role in an output schema`,
  );
}

export function assertFilePlacement(
  where: "body" | "error responses" | "events" | "headers" | "params" | "query",
  description: SchemaDescription | undefined,
  context: string,
): void {
  if (descriptionContains(description, FILE_KINDS)) {
    throw new TypeError(
      `${context} declares v.file in ${where}: v.file is only supported in a multipart body`,
    );
  }
}

import { mediaEssence } from "@kamski-js/core/internal";
import type { Schema } from "@kamski-js/core";
import { isRawOutput, json, type Endpoint } from "./endpoint.ts";

function declaredShape(
  endpoint: Endpoint,
  value: Response,
  declarations: { outputSchema: Schema<unknown> | null; rawEssences: readonly string[] },
): { schema: Schema<unknown> | null; rawEssences: readonly string[] } {
  if (value.status === endpoint.status) {
    return { rawEssences: declarations.rawEssences, schema: declarations.outputSchema };
  }
  const entry = endpoint.errors[value.status],
    declared = entry !== undefined && "schema" in entry ? entry.schema : entry;
  if (declared === undefined) {
    return { rawEssences: [], schema: null };
  }
  if (isRawOutput(declared)) {
    return {
      rawEssences: declared.contentTypes.map((contentType) => mediaEssence(contentType)),
      schema: null,
    };
  }
  return { rawEssences: [], schema: declared };
}

export async function declaredResponse(
  endpoint: Endpoint,
  value: Response,
  declarations: { outputSchema: Schema<unknown> | null; rawEssences: readonly string[] },
): Promise<Response> {
  const failed = json(500, { error: "response_validation_failed" }),
    shape = declaredShape(endpoint, value, declarations),
    actual = mediaEssence(value.headers.get("content-type"));
  if (
    responseHeadersProblem(shape.headers, headerNamesOf(value), ["content-type", "set-cookie"]) !==
    null
  ) {
    return failed;
  }
  if (shape.rawEssences.length > 0) {
    return shape.rawEssences.includes(actual) ? acceptedResponse(value, shape.isError) : failed;
  }
  if (shape.schema === null || actual !== "application/json") {
    return failed;
  }
  try {
    const text = await value.clone().text(),
      parsed: unknown = text === "" ? null : (JSON.parse(text) as unknown);
    return shape.schema.run(parsed).ok ? acceptedResponse(value, shape.isError) : failed;
  } catch {
    return failed;
  }
}

export interface DeclaredErrorInfo {
  errorStatuses: number[];
  rawErrorStatuses: number[];
}

export function declaredErrorInfo(endpoint: Endpoint): DeclaredErrorInfo {
  const errorStatuses: number[] = [],
    rawErrorStatuses: number[] = [];
  for (const [statusText, entry] of Object.entries(endpoint.errors)) {
    const status = Number(statusText),
      declared = "schema" in entry ? entry.schema : entry;
    errorStatuses.push(status);
    if (isRawOutput(declared)) {
      rawErrorStatuses.push(status);
    }
  }
  errorStatuses.sort((a, b) => a - b);
  rawErrorStatuses.sort((a, b) => a - b);
  return { errorStatuses, rawErrorStatuses };
}

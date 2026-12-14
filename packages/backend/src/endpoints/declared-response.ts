import { mediaEssence } from "../media-type.ts";
import type { Schema } from "../validation/schema.ts";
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
    { schema, rawEssences } = declaredShape(endpoint, value, declarations),
    actual = mediaEssence(value.headers.get("content-type"));
  if (rawEssences.length > 0) {
    return rawEssences.includes(actual) ? value : failed;
  }
  if (schema === null || actual !== "application/json") {
    return failed;
  }
  try {
    const text = await value.clone().text(),
      parsed: unknown = text === "" ? null : (JSON.parse(text) as unknown);
    return schema.run(parsed).ok ? value : failed;
  } catch {
    return failed;
  }
}

import { mediaEssence } from "../media-type.ts";
import type { Schema } from "../validation/schema.ts";
import { isRawOutput, json, type Endpoint } from "./endpoint.ts";

function declaredShape(
  endpoint: Endpoint,
  value: Response,
  declarations: { outputSchema: Schema<unknown> | null; rawEssence: string | null },
): { schema: Schema<unknown> | null; rawEssence: string | null } {
  if (value.status === endpoint.status) {
    return { rawEssence: declarations.rawEssence, schema: declarations.outputSchema };
  }
  const entry = endpoint.errors[value.status],
    declared = entry !== undefined && "schema" in entry ? entry.schema : entry;
  if (declared === undefined) {
    return { rawEssence: null, schema: null };
  }
  if (isRawOutput(declared)) {
    return { rawEssence: mediaEssence(declared.contentType), schema: null };
  }
  return { rawEssence: null, schema: declared };
}

export async function declaredResponse(
  endpoint: Endpoint,
  value: Response,
  declarations: { outputSchema: Schema<unknown> | null; rawEssence: string | null },
): Promise<Response> {
  const failed = json(500, { error: "response_validation_failed" }),
    { schema, rawEssence } = declaredShape(endpoint, value, declarations),
    actual = mediaEssence(value.headers.get("content-type"));
  if (rawEssence !== null) {
    return actual === rawEssence ? value : failed;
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

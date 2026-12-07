/**
 * OpenAPI 生成：エンドポイント宣言と検証スキーマの内省情報から、
 * OpenAPI 3.1 の文書を作る。
 *
 * 変換は自前バリデータの現行の種類だけを対象とし、内省情報を持たない
 * スキーマに当たったら黙って落とさずエラーにする（宣言が文書から
 * 静かに消える事故を防ぐ）。coerce.number はワイヤ上は文字列である
 * ため { type: "string" } になり、ファイルは multipart の binary に
 * なる。optional は親（object の required / パラメータの required）
 * で表すため、それ自体は中身に素通しする。
 */
import type { RouteEntry } from "../endpoints/dispatch.ts";
import { isMultipartBody } from "../endpoints/endpoint.ts";
import type { Schema, SchemaDescription } from "../validation/validator.ts";

/** JSON Schema の断片（変換の出力）。 */
export type JsonSchema = Record<string, unknown>;

/** スキーマを JSON Schema へ変換する。内省情報がなければエラー。 */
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
      // 読み替えはサーバ側の都合であり、ワイヤ上は文字列である。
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

/** OpenAPI 文書の基本情報。 */
export interface OpenApiOptions {
  title: string;
  version: string;
}

/**
 * ディスパッチ表から OpenAPI 3.1 文書を作る。宣言パスは [id] 形式から
 * {id} 形式へ写す。応答は 200（output の形）と 400（検証失敗の固定形）
 * を必ず載せる。
 */
export function generateOpenApi(
  routes: readonly RouteEntry[],
  options: OpenApiOptions,
): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const entry of routes) {
    const { endpoint } = entry;
    // OpenAPI のパス式には rest の表現がないため、[...name] も
    // 単一のパラメータ {name} に写す（残り全部を受ける意味は失われる）。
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
      "200": {
        content: { "application/json": { schema: schemaToJsonSchema(endpoint.output) } },
        description: "OK",
      },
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

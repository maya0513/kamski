import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, generateOpenApi } from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

const getUser = defineEndpoint(
  {
    auth: "public",
    input: { params: v.object({ id: v.string() }) },
    method: "GET",
    output: v.object({ name: v.string() }),
    path: "/users/[id]",
  },
  async (): Promise<{ name: string }> => ({ name: "aya" }),
);

const validationErrorSchema = {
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

describe("generateOpenApi fixed responses", () => {
  it("describes the fixed responses and the full validation error schema", () => {
    const doc = generateOpenApi([entryOf(getUser)], { title: "T", version: "0" }) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const responses = doc.paths["/users/{id}"]?.get?.responses as
      | Record<string, Record<string, unknown>>
      | undefined;
    expect(responses?.["200"]?.description).toBe("OK");
    expect(responses?.["400"]?.description).toBe("Validation failed");
    const content = responses?.["400"]?.content as Record<string, { schema: unknown }>;
    expect(content["application/json"]?.schema).toEqual(validationErrorSchema);
  });
});

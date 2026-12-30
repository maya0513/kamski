import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { schemaToJsonSchema } from "./build/openapi.ts";

describe("schemaToJsonSchema strict objects", () => {
  it("closes strict objects and leaves defaulted fields out of required", () => {
    const page = v.default(v.coerce.number({ int: true }), 1);
    const schema = v.object({ page, q: v.string() }, { strict: true });
    expect(schemaToJsonSchema(schema)).toEqual({
      additionalProperties: false,
      properties: { page: { type: "integer" }, q: { type: "string" } },
      required: ["q"],
      type: "object",
    });
  });
});

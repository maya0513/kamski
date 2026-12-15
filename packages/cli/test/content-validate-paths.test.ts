import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { schemaDescriptionOf, validateEntryData } from "../src/build/content-validate.ts";
import { reference } from "@kamski-js/frontend/content";

describe("validateEntryData nested issue paths", () => {
  it("names unknown fields inside array items by index", () => {
    const item = v.object({ name: v.string() }),
      schema = v.object({ items: v.array(item) });
    let message = "";
    try {
      validateEntryData({
        collection: "posts",
        file: "a.md",
        schema,
        value: {
          items: [
            { name: "a", extra: 1 },
            { name: "b", other: 2 },
          ],
        },
      });
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain('a.md: items[0].extra: unknown field "extra"');
    expect(message).toContain('a.md: items[1].other: unknown field "other"');
  });

  it("names non-JSON values inside arrays and later siblings", () => {
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({
          value: { list: [{ run: () => 1 }], meta: { run: () => 2 }, tail: { run: () => 3 } },
        }),
      },
    };
    let message = "";
    try {
      validateEntryData({ collection: "posts", file: "a.md", schema, value: {} });
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("a.md: list[0].run: schema output must be JSON data");
    expect(message).toContain("a.md: meta.run: schema output must be JSON data");
    expect(message).toContain("a.md: tail.run: schema output must be JSON data");
  });

  it("keeps numeric segments in Standard Schema issue paths", () => {
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: () => ({ issues: [{ message: "first is bad", path: [0, "title"] }] }),
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema, value: {} }),
    ).toThrow("a.md: [0].title: first is bad");
  });

  it("rejects a kamski schema result whose ok flag is not a boolean", () => {
    const schema = { runAt: () => ({ ok: "yes", value: { title: "x" } }) };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema, value: {} }),
    ).toThrow("schema returned an invalid validation result");
  });

  it("recognizes every schema description kind", () => {
    const schemas = [
      v.string(),
      v.number(),
      v.boolean(),
      v.null(),
      v.literal("post"),
      v.file(),
      reference("authors"),
      v.coerce.boolean(),
      v.coerce.number(),
      v.optional(v.string()),
      v.array(v.string()),
      v.object({}),
      v.union([v.string(), v.number()]),
    ];
    expect(schemas.map((schema) => schemaDescriptionOf(schema)?.kind)).toEqual([
      "string",
      "number",
      "boolean",
      "null",
      "literal",
      "file",
      "reference",
      "coerce-boolean",
      "coerce-number",
      "optional",
      "array",
      "object",
      "union",
    ]);
    expect(schemaDescriptionOf({ description: { kind: "mystery" } })).toBeUndefined();
    expect(schemaDescriptionOf({ description: "object" })).toBeUndefined();
    expect(schemaDescriptionOf({ description: { kind: 3 } })).toBeUndefined();
  });
});

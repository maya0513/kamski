import { describe, expect, it } from "vite-plus/test";
import { makeSchema, v, type Infer, type InputOf } from "./index.ts";

describe("v.default", () => {
  it("supplies the declared value only when the input is absent", () => {
    const schema = v.object({
      page: v.default(v.coerce.number({ int: true, min: 1 }), 1),
      q: v.optional(v.string()),
      sort: v.default(v.string(), "new"),
    });
    expect(schema.run({})).toEqual({ ok: true, value: { page: 1, sort: "new" } });
    expect(schema.run({ page: "3", q: "x", sort: "old" })).toEqual({
      ok: true,
      value: { page: 3, q: "x", sort: "old" },
    });
    expect(schema.run({ page: "0" }).ok).toBe(false);
    expect(schema.run({ page: undefined })).toEqual({
      ok: true,
      value: { page: 1, sort: "new" },
    });
    const output: Infer<typeof schema> = { page: 2, sort: "new" };
    const input: InputOf<typeof schema> = {};
    expect([output.page, input]).toEqual([2, {}]);
  });

  it("clones array and object defaults for each run", () => {
    const tags = v.array(v.string());
    const filter = v.default(v.object({ tags }), { tags: ["a"] });
    const tag = v.default(v.array(v.string()), ["x"]);
    const schema = v.object({ filter, tag });
    const first = schema.run({});
    expect(first).toEqual({ ok: true, value: { filter: { tags: ["a"] }, tag: ["x"] } });
    if (first.ok) {
      first.value.filter.tags.push("b");
      first.value.tag.push("y");
    }
    expect(schema.run({})).toEqual({
      ok: true,
      value: { filter: { tags: ["a"] }, tag: ["x"] },
    });
    const standalone = v.default(v.string(), "fallback");
    expect(standalone.run(undefined)).toEqual({ ok: true, value: "fallback" });
    expect(standalone.run("given")).toEqual({ ok: true, value: "given" });
    expect(standalone.hasDefault).toBe(true);
    expect(standalone.description).toEqual({ inner: { kind: "string" }, kind: "optional" });
  });

  it("keeps an undescribed inner schema undescribed", () => {
    const inner = makeSchema<string>((value, path) =>
      typeof value === "string"
        ? { ok: true, value }
        : {
            issues: [{ code: "not_a_string", message: "value must be a string", path: [...path] }],
            ok: false,
          },
    );
    const schema = v.default(inner, "fallback");
    expect(schema.description).toBeUndefined();
    expect(schema.run(undefined)).toEqual({ ok: true, value: "fallback" });
  });
});

describe("v.object strict", () => {
  it("rejects undeclared fields only when strict is declared", () => {
    const loose = v.object({ q: v.optional(v.string()) });
    expect(loose.run({ extra: "1", q: "x" })).toEqual({ ok: true, value: { q: "x" } });
    expect(loose.description).toEqual({
      kind: "object",
      shape: { q: { inner: { kind: "string" }, kind: "optional" } },
    });
    const strict = v.object({ q: v.optional(v.string()) }, { strict: true });
    expect(strict.run({ q: "x" })).toEqual({ ok: true, value: { q: "x" } });
    expect(strict.run({ extra: "1", other: "2", q: "x" })).toEqual({
      ok: false,
      issues: [
        {
          code: "unknown_field",
          message: "extra is not a declared field",
          params: { field: "extra" },
          path: ["extra"],
        },
        {
          code: "unknown_field",
          message: "other is not a declared field",
          params: { field: "other" },
          path: ["other"],
        },
      ],
    });
    expect(strict.description?.strict).toBe(true);
    const explicit = v.object({ q: v.string() }, { strict: false });
    expect(explicit.run({ extra: "1", q: "x" })).toEqual({ ok: true, value: { q: "x" } });
    expect(explicit.description?.strict).toBeUndefined();
  });

  it("rejects unknown or mistyped options", () => {
    expect(() => v.object({}, { strict: "yes" as never })).toThrow(
      "v.object strict must be a boolean",
    );
    expect(() => v.object({}, { strip: true } as never)).toThrow(
      'v.object options has an unknown field "strip": known fields are strict',
    );
  });
});

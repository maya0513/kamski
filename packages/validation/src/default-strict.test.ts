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

describe("v.default value cloning", () => {
  it("keeps a File default as the same file instead of an empty object", () => {
    const file = new File(["abc"], "a.txt", { type: "text/plain" });
    const schema = v.default(v.file(), file);
    const result = schema.run(undefined);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe(file);
      expect(result.value.name).toBe("a.txt");
    }
  });

  it("snapshots plain defaults at declaration time", () => {
    const declared = { tags: ["a"] };
    const inner = v.object({ tags: v.array(v.string()) });
    const schema = v.default(inner, declared);
    declared.tags.push("mutated");
    expect(schema.run(undefined)).toEqual({ ok: true, value: { tags: ["a"] } });
  });

  it("preserves shared and cyclic plain defaults without recursing forever", () => {
    interface Node {
      name: string;
      self?: Node;
      shared?: { n: number };
      twin?: { n: number };
    }
    const shared = { n: 1 };
    const node: Node = { name: "root", shared, twin: shared };
    node.self = node;
    const inner = makeSchema<Node>((value, path) =>
      typeof value === "object" && value !== null
        ? { ok: true, value: value as Node }
        : {
            issues: [
              { code: "not_an_object", message: "value must be an object", path: [...path] },
            ],
            ok: false,
          },
    );
    const schema = v.default(inner, node);
    const first = schema.run(undefined);
    const second = schema.run(undefined);
    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(first.value).not.toBe(node);
      expect(first.value.self).toBe(first.value);
      expect(first.value.shared).toBe(first.value.twin);
      expect(second.value.self).toBe(second.value);
      expect(second.value.shared).not.toBe(first.value.shared);
    }
  });

  it("preserves a cyclic array default", () => {
    const cyclic: unknown[] = ["x"];
    cyclic.push(cyclic);
    const inner = makeSchema<unknown[]>((value, path) =>
      Array.isArray(value)
        ? { ok: true, value }
        : {
            issues: [{ code: "not_an_array", message: "value must be an array", path: [...path] }],
            ok: false,
          },
    );
    const result = v.default(inner, cyclic).run(undefined);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).not.toBe(cyclic);
      expect(result.value[0]).toBe("x");
      expect(result.value[1]).toBe(result.value);
    }
  });

  it("preserves holes in an array default", () => {
    const sparse: string[] = [];
    sparse.length = 2;
    sparse[1] = "b";
    const result = v.default(v.array(v.string()), sparse).run(undefined);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(2);
      expect(Object.hasOwn(result.value, 0)).toBe(false);
      expect(result.value[1]).toBe("b");
    }
  });

  it("keeps a __proto__ key in a plain default as an own property", () => {
    const declared: unknown = JSON.parse('{"__proto__":{"polluted":true}}');
    const inner = makeSchema<Record<string, unknown>>((value, path) =>
      typeof value === "object" && value !== null
        ? { ok: true, value: value as Record<string, unknown> }
        : {
            issues: [
              { code: "not_an_object", message: "value must be an object", path: [...path] },
            ],
            ok: false,
          },
    );
    const result = v.default(inner, declared as Record<string, unknown>).run(undefined);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.hasOwn(result.value, "__proto__")).toBe(true);
      expect(Object.getPrototypeOf(result.value)).toBe(Object.prototype);
    }
  });
});

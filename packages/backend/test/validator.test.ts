import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { v, type Infer } from "../src/index.ts";
import { appendIssues, type Issue } from "../src/validation/schema.ts";

describe("v.string", () => {
  it("accepts strings and applies length and pattern constraints", () => {
    expect(v.string().run("abc")).toEqual({ ok: true, value: "abc" });
    expect(v.string({ minLength: 2 }).run("a")).toEqual({
      ok: false,
      issues: [{ path: [], code: "too_short", message: "値 は 2 文字以上でなければなりません" }],
    });
    expect(v.string({ maxLength: 2 }).run("abc")).toEqual({
      ok: false,
      issues: [{ path: [], code: "too_long", message: "値 は 2 文字以下でなければなりません" }],
    });
    expect(v.string({ maxLength: 2 }).run("ab")).toEqual({ ok: true, value: "ab" });
    expect(v.string({ pattern: /^\d+$/u }).run("12a")).toEqual({
      ok: false,
      issues: [{ path: [], code: "pattern_mismatch", message: "値 は形式が正しくありません" }],
    });
    expect(v.string({ pattern: /^\d+$/u }).run("123")).toEqual({ ok: true, value: "123" });
  });

  it("rejects non-strings and is safe against stateful patterns", () => {
    expect(v.string().run(42)).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_a_string", message: "値 は文字列でなければなりません" }],
    });
    const stateful = v.string({ pattern: /^a+$/gu });
    expect(stateful.run("aa").ok).toBe(true);
    expect(stateful.run("aa").ok).toBe(true);
  });
});

describe("v.number", () => {
  it("accepts numbers and applies int/min/max", () => {
    expect(v.number().run(1.5)).toEqual({ ok: true, value: 1.5 });
    expect(v.number({ int: true }).run(2)).toEqual({ ok: true, value: 2 });
    expect(v.number({ min: 0, max: 10 }).run(0)).toEqual({ ok: true, value: 0 });
    expect(v.number({ min: 0, max: 10 }).run(10)).toEqual({ ok: true, value: 10 });
    expect(v.number({ int: true }).run(1.5)).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_an_integer", message: "値 は整数でなければなりません" }],
    });
    expect(v.number({ min: 0 }).run(-1)).toEqual({
      ok: false,
      issues: [{ path: [], code: "too_small", message: "値 は 0 以上でなければなりません" }],
    });
    expect(v.number({ max: 10 }).run(11)).toEqual({
      ok: false,
      issues: [{ path: [], code: "too_big", message: "値 は 10 以下でなければなりません" }],
    });
  });

  it("rejects non-numbers and NaN, without string coercion", () => {
    expect(v.number().run("2")).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_a_number", message: "値 は数値でなければなりません" }],
    });
    expect(v.number().run(Number.NaN).ok).toBe(false);
  });
});

describe("v.boolean / v.null / v.literal", () => {
  it("checks the exact kinds of values", () => {
    expect(v.boolean().run(false)).toEqual({ ok: true, value: false });
    expect(v.boolean().run("true")).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_a_boolean", message: "値 は真偽値でなければなりません" }],
    });
    expect(v.null().run(null)).toEqual({ ok: true, value: null });
    expect(v.null().run(undefined)).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_null", message: "値 は null でなければなりません" }],
    });
    expect(v.literal("ok").run("ok")).toEqual({ ok: true, value: "ok" });
    expect(v.literal("ok").run("ng")).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_a_literal", message: '値 は "ok" でなければなりません' }],
    });
    expect(v.literal(201).run(201)).toEqual({ ok: true, value: 201 });
    expect(v.literal(true).run(false).ok).toBe(false);
  });
});

describe("v.coerce.number", () => {
  it("reads numeric strings and then applies the number constraints", () => {
    expect(v.coerce.number().run("2")).toEqual({ ok: true, value: 2 });
    expect(v.coerce.number().run(" 2.5 ")).toEqual({ ok: true, value: 2.5 });
    expect(v.coerce.number({ int: true }).run("2.5")).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_an_integer", message: "値 は整数でなければなりません" }],
    });
    expect(v.coerce.number({ min: 1 }).run("0")).toEqual({
      ok: false,
      issues: [{ path: [], code: "too_small", message: "値 は 1 以上でなければなりません" }],
    });
    expect(v.coerce.number({ max: 5 }).run("6").ok).toBe(false);
  });

  it("rejects empty, non-numeric and non-string input", () => {
    for (const bad of ["", " ", "abc", "Infinity"]) {
      expect(v.coerce.number().run(bad)).toEqual({
        ok: false,
        issues: [{ path: [], code: "not_a_number", message: "値 は数値でなければなりません" }],
      });
    }
    expect(v.coerce.number().run(2)).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_a_string", message: "値 は文字列でなければなりません" }],
    });
  });
});

describe("v.coerce.boolean", () => {
  it("reads the strings form controls deliver for a boolean", () => {
    expect(v.coerce.boolean().run("true")).toEqual({ ok: true, value: true });
    expect(v.coerce.boolean().run("on")).toEqual({ ok: true, value: true });
    expect(v.coerce.boolean().run("false")).toEqual({ ok: true, value: false });
    expect(v.coerce.boolean().run("off")).toEqual({ ok: true, value: false });
    expect(v.coerce.boolean().run(" true ")).toEqual({ ok: true, value: true });
    expect(v.coerce.boolean().description).toStrictEqual({ kind: "coerce-boolean" });
  });

  it("rejects every other string and non-string input", () => {
    for (const bad of ["", " ", "1", "0", "yes", "TRUE", "checked"]) {
      expect(v.coerce.boolean().run(bad)).toEqual({
        ok: false,
        issues: [{ path: [], code: "not_a_boolean", message: "値 は真偽値でなければなりません" }],
      });
    }
    expect(v.coerce.boolean().run(true)).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_a_string", message: "値 は文字列でなければなりません" }],
    });
    expect(v.coerce.boolean().run(1).ok).toBe(false);
  });
});

describe("v.optional / v.array", () => {
  it("optional passes undefined through and delegates otherwise", () => {
    const schema = v.optional(v.string());
    expect(schema.isOptional).toBe(true);
    expect(v.string().isOptional).toBeUndefined();
    expect(schema.run(undefined)).toEqual({ ok: true, value: undefined });
    expect(schema.run("x")).toEqual({ ok: true, value: "x" });
    expect(schema.run(1).ok).toBe(false);
  });

  it("array validates each element and reports index paths", () => {
    const schema = v.array(v.number({ int: true }));
    expect(schema.run([1, 2])).toEqual({ ok: true, value: [1, 2] });
    expect(schema.run("nope")).toEqual({
      ok: false,
      issues: [{ path: [], code: "not_an_array", message: "値 は配列でなければなりません" }],
    });
    expect(schema.run([1, "a", 2.5])).toEqual({
      ok: false,
      issues: [
        { path: [1], code: "not_a_number", message: "1 は数値でなければなりません" },
        { path: [2], code: "not_an_integer", message: "2 は整数でなければなりません" },
      ],
    });
  });
});

describe("v.object", () => {
  const schema = v.object({
    name: v.string({ minLength: 1 }),
    age: v.number({ int: true, min: 0 }),
    nick: v.optional(v.string()),
    address: v.object({ zip: v.string({ pattern: /^\d{3}$/u }) }),
  });

  it("accepts conforming values, strips undeclared keys, and drops optional keys set to undefined", () => {
    expect(
      schema.run({
        name: "aya",
        age: 20,
        address: { zip: "100", extra: 1 },
        secret: "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      }),
    ).toEqual({ ok: true, value: { name: "aya", age: 20, address: { zip: "100" } } });
    expect(schema.run({ name: "aya", age: 20, nick: "a", address: { zip: "100" } })).toEqual({
      ok: true,
      value: { name: "aya", age: 20, nick: "a", address: { zip: "100" } },
    });
    expect(
      schema.run({ name: "aya", age: 20, nick: undefined, address: { zip: "100" } }),
    ).toStrictEqual({
      ok: true,
      value: { name: "aya", age: 20, address: { zip: "100" } },
    });
  });

  it("reports required, nested and multiple failures with paths", () => {
    expect(schema.run({ age: 20, address: { zip: "100" } })).toEqual({
      ok: false,
      issues: [{ path: ["name"], code: "required", message: "name は必須です" }],
    });
    expect(schema.run({ name: "aya", age: 20, address: { zip: "ab" } })).toEqual({
      ok: false,
      issues: [
        {
          path: ["address", "zip"],
          code: "pattern_mismatch",
          message: "zip は形式が正しくありません",
        },
      ],
    });
    const result = schema.run({ name: "", age: -1, address: { zip: "100" } });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((issue) => issue.path)).toEqual([["name"], ["age"]]);
    }
    expect(schema.run({ name: "aya", age: 20, nick: 3, address: { zip: "100" } }).ok).toBe(false);
  });

  it("rejects non-objects", () => {
    for (const bad of [null, [1], "x", 42]) {
      expect(schema.run(bad)).toEqual({
        ok: false,
        issues: [
          { path: [], code: "not_an_object", message: "値 はオブジェクトでなければなりません" },
        ],
      });
    }
  });

  it("infers the output type from the declaration, including optional keys", () => {
    interface Expected {
      name: string;
      age: number;
      nick?: string;
      address: { zip: string };
    }
    const forward: Expected = null as unknown as Infer<typeof schema>,
      backward: Infer<typeof schema> = null as unknown as Expected,
      viaNamespace: v.Infer<typeof schema> = null as unknown as Infer<typeof schema>,
      backAgain: Infer<typeof schema> = null as unknown as v.Infer<typeof schema>;
    expect([forward, backward, viaNamespace, backAgain]).toEqual([null, null, null, null]);
  });
});

describe("v.union", () => {
  it("takes the first matching branch and fails with a single issue", () => {
    const schema = v.union([v.number(), v.string()]);
    expect(schema.run(3)).toEqual({ ok: true, value: 3 });
    expect(schema.run("x")).toEqual({ ok: true, value: "x" });
    expect(schema.run(true)).toEqual({
      ok: false,
      issues: [{ path: [], code: "no_union_match", message: "値 はいずれの形式にも一致しません" }],
    });
    type Expected = number | string;
    const forward: Expected = null as unknown as Infer<typeof schema>,
      backward: Infer<typeof schema> = null as unknown as Expected;
    expect([forward, backward]).toEqual([null, null]);
  });
});

describe("schema descriptions", () => {
  it("carries exactly the declared options, with no keys for unset options", () => {
    expect(v.string().description).toStrictEqual({ kind: "string" });
    expect(v.string({ minLength: 2 }).description).toStrictEqual({
      kind: "string",
      minLength: 2,
    });
    expect(v.number().description).toStrictEqual({ kind: "number" });
    expect(v.number({ int: true, max: 5, min: 1 }).description).toStrictEqual({
      int: true,
      kind: "number",
      max: 5,
      min: 1,
    });
    expect(v.file().description).toStrictEqual({ kind: "file" });
    expect(v.file({ maxSize: 10 }).description).toStrictEqual({ kind: "file", maxSize: 10 });
    expect(v.file({ types: ["text/plain"] }).description).toStrictEqual({
      kind: "file",
      types: ["text/plain"],
    });
    expect(v.file({ maxSize: 10, types: ["text/plain"] }).description).toStrictEqual({
      kind: "file",
      maxSize: 10,
      types: ["text/plain"],
    });
  });
});

describe("properties", () => {
  const schema = v.object({
    name: v.string({ minLength: 1 }),
    age: v.number({ int: true, min: 0, max: 150 }),
    tags: v.array(v.string()),
  });

  it("accepts every generated conforming record", () => {
    const arbitrary = fc.record({
      name: fc.string({ minLength: 1 }),
      age: fc.integer({ min: 0, max: 150 }),
      tags: fc.array(fc.string()),
    });
    fc.assert(fc.property(arbitrary, (value) => schema.run(value).ok));
  });

  it("is total: any value either passes or yields at least one issue", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        const result = schema.run(value);
        return result.ok || result.issues.length > 0;
      }),
    );
  });
});

describe("validator option hardening", () => {
  it("rejects non-finite numbers and invalid constraint options", () => {
    expect(v.number().run(Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(v.number().run(Number.NEGATIVE_INFINITY).ok).toBe(false);
    expect(() => v.number({ min: Number.NaN })).toThrow(TypeError);
    expect(() => v.number({ max: Number.POSITIVE_INFINITY })).toThrow(TypeError);
    expect(() => v.number({ min: 2, max: 1 })).toThrow(TypeError);
    expect(() => v.coerce.number({ min: Number.NaN })).toThrow(TypeError);
    expect(() => v.string({ minLength: Number.NaN })).toThrow(TypeError);
    expect(() => v.string({ maxLength: -1 })).toThrow(TypeError);
    expect(() => v.string({ minLength: 3, maxLength: 2 })).toThrow(TypeError);
    expect(() => v.file({ maxSize: Number.NaN })).toThrow(TypeError);
    expect(() => v.literal(Number.POSITIVE_INFINITY)).toThrow(TypeError);
  });

  it("caps collected issues and keeps __proto__ as an own key", () => {
    const many = v.array(v.number()).run(Array.from({ length: 500 }, () => "x"));
    expect(many.ok).toBe(false);
    if (!many.ok) {
      expect(many.issues).toHaveLength(100);
    }
    expect(() => v.object({ __proto__: v.string() } as never)).toThrow(TypeError);
    const schema = v.object(Object.fromEntries([["__proto__", v.string()]]));
    const result = schema.run(JSON.parse('{"__proto__":"kept"}') as unknown);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.hasOwn(result.value, "__proto__")).toBe(true);
      expect(JSON.stringify(result.value)).toBe('{"__proto__":"kept"}');
    }
  });
});

describe("schema construction snapshots", () => {
  it("ignores options mutated after construction", () => {
    const stringOptions = { minLength: 2 };
    const stringSchema = v.string(stringOptions);
    stringOptions.minLength = 10;
    expect(stringSchema.run("abc").ok).toBe(true);
    const numberOptions = { min: 0 };
    const numberSchema = v.number(numberOptions);
    numberOptions.min = 100;
    expect(numberSchema.run(1).ok).toBe(true);
    const coerceOptions = { min: 0 };
    const coerceSchema = v.coerce.number(coerceOptions);
    coerceOptions.min = 100;
    expect(coerceSchema.run("1").ok).toBe(true);
    const fileOptions = { maxSize: 10, types: ["text/plain"] };
    const fileSchema = v.file(fileOptions);
    fileOptions.maxSize = 0;
    fileOptions.types.push("image/png");
    const file = new File(["x"], "a.txt", { type: "text/plain; charset=utf-8" });
    expect(fileSchema.run(file).ok).toBe(true);
    const png = new File(["x"], "a.png", { type: "image/png" });
    expect(fileSchema.run(png).ok).toBe(false);
    const members = [v.literal("a")];
    const unionSchema = v.union(members);
    members.push(v.literal("b") as never);
    expect(unionSchema.run("b").ok).toBe(false);
  });

  it("appendIssues caps without mutating the incoming list", () => {
    const issue: Issue = { code: "x", message: "x", path: [] };
    const next = Array.from({ length: 150 }, () => issue);
    const merged = appendIssues(null, next);
    expect(merged).toHaveLength(100);
    expect(merged).not.toBe(next);
    expect(next).toHaveLength(150);
    expect(appendIssues(merged, [issue])).toHaveLength(100);
  });
});

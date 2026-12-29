import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { v, type Infer } from "./index.ts";
import { appendIssues, type Issue } from "./schema.ts";
import { expectPlainError } from "../../../scripts/test-helpers/declaration-errors.ts";

describe("v.union", () => {
  it("takes the first matching branch and fails with a single issue", () => {
    const schema = v.union([v.number(), v.string()]);
    expect(schema.run(3)).toEqual({ ok: true, value: 3 });
    expect(schema.run("x")).toEqual({ ok: true, value: "x" });
    expect(schema.run(true)).toEqual({
      ok: false,
      issues: [
        {
          path: [],
          code: "no_union_match",
          message: "value does not match any of the allowed formats",
          params: { field: "value" },
        },
      ],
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

  it("accepts every generated conforming record", async () => {
    const arbitrary = fc.record({
      name: fc.string({ minLength: 1 }),
      age: fc.integer({ min: 0, max: 150 }),
      tags: fc.array(fc.string()),
    });
    await fc.assert(fc.property(arbitrary, (value) => schema.run(value).ok));
  });

  it("is total: any value either passes or yields at least one issue", async () => {
    await fc.assert(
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
    expectPlainError(() => v.number({ min: Number.NaN }));
    expectPlainError(() => v.number({ max: Number.POSITIVE_INFINITY }));
    expectPlainError(() => v.number({ min: 2, max: 1 }));
    expectPlainError(() => v.coerce.number({ min: Number.NaN }));
    expectPlainError(() => v.string({ minLength: Number.NaN }));
    expectPlainError(() => v.string({ maxLength: -1 }));
    expectPlainError(() => v.string({ minLength: 3, maxLength: 2 }));
    expectPlainError(() => v.file({ maxSize: Number.NaN }));
    expectPlainError(() => v.literal(Number.POSITIVE_INFINITY));
  });

  it("caps collected issues and keeps __proto__ as an own key", () => {
    const many = v.array(v.number()).run(Array.from({ length: 500 }, () => "x"));
    expect(many.ok).toBe(false);
    if (!many.ok) {
      expect(many.issues).toHaveLength(100);
    }
    const shape: Record<string, ReturnType<typeof v.string>> = {};
    const value: Record<string, number> = {};
    for (let index = 0; index < 120; index += 1) {
      shape[`field-${index}`] = v.string();
      value[`field-${index}`] = index;
    }
    const capped = v.object(shape).run(value);
    expect(capped.ok).toBe(false);
    if (!capped.ok) {
      expect(capped.issues).toHaveLength(100);
      expect(capped.issues.at(-1)?.path).toEqual(["field-99"]);
    }
    const missing = v.object(shape).run({});
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.issues).toHaveLength(100);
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

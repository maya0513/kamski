import { describe, expect, it } from "vite-plus/test";
import { v, type Schema, type StandardSchema } from "../src/index.ts";

describe("standard schema props", () => {
  const schemas: [string, Schema<unknown>][] = [
    ["string", v.string()],
    ["number", v.number()],
    ["boolean", v.boolean()],
    ["literal", v.literal("ok")],
    ["null", v.null()],
    ["optional", v.optional(v.string())],
    ["array", v.array(v.number())],
    ["object", v.object({ name: v.string() })],
    ["union", v.union([v.string(), v.number()])],
    ["coerce.number", v.coerce.number()],
    ["coerce.boolean", v.coerce.boolean()],
  ];

  it("every schema carries ~standard with version 1 and vendor kamski", () => {
    for (const [name, schema] of schemas) {
      const standard = schema["~standard"];
      expect(standard.version, name).toBe(1);
      expect(standard.vendor, name).toBe("kamski");
      expect(typeof standard.validate, name).toBe("function");
      expect(standard.types, name).toBeUndefined();
    }
  });
});

describe("standard validate results", () => {
  it("returns { value } on success", () => {
    expect(v.string()["~standard"].validate("hello")).toEqual({ value: "hello" });
    expect(v.number({ int: true })["~standard"].validate(3)).toEqual({ value: 3 });
    expect(v.boolean()["~standard"].validate(false)).toEqual({ value: false });
    expect(v.literal("ok")["~standard"].validate("ok")).toEqual({ value: "ok" });
    expect(v.null()["~standard"].validate(null)).toEqual({ value: null });
  });

  it("returns { issues } with message only for a root failure", () => {
    const result = v.string()["~standard"].validate(42);
    expect(result).toEqual({ issues: [{ message: "value must be a string" }] });
    if ("issues" in result) {
      expect(result.issues[0]).not.toHaveProperty("path");
      expect(result.issues[0]).not.toHaveProperty("code");
    }
  });

  it("maps nested failures to key-path issues without prefixes or codes", () => {
    const item = v.object({ name: v.string() });
    const schema = v.object({
      items: v.array(item),
      title: v.string(),
    });
    const result = schema["~standard"].validate({ items: [{ name: 1 }], title: 2 });
    if (!("issues" in result)) {
      throw new Error("expected issues");
    }
    expect(result.issues).toEqual([
      { message: "name must be a string", path: ["items", 0, "name"] },
      { message: "title must be a string", path: ["title"] },
    ]);
  });

  it("reports missing required keys with their path", () => {
    const result = v.object({ name: v.string() })["~standard"].validate({});
    expect(result).toEqual({ issues: [{ message: "name is required", path: ["name"] }] });
  });

  it("keeps the object contract: undeclared keys are dropped from the value", () => {
    const schema = v.object({ name: v.string() });
    expect(schema["~standard"].validate({ extra: 1, name: "a" })).toEqual({
      value: { name: "a" },
    });
  });

  it("validates optional and union schemas", () => {
    expect(v.optional(v.string())["~standard"].validate(undefined)).toEqual({
      value: undefined,
    });
    const union = v.union([v.string(), v.number()]);
    expect(union["~standard"].validate(1)).toEqual({ value: 1 });
    const failed = union["~standard"].validate(true);
    expect("issues" in failed).toBe(true);
  });

  it("agrees with the internal run() on success and failure", () => {
    const schema = v.object({ age: v.number({ min: 0 }) });
    expect(schema.run({ age: 3 }).ok).toBe(true);
    expect("value" in schema["~standard"].validate({ age: 3 })).toBe(true);
    expect(schema.run({ age: -1 }).ok).toBe(false);
    expect("issues" in schema["~standard"].validate({ age: -1 })).toBe(true);
  });
});

describe("standard validate for coerce.number", () => {
  it("accepts strings and returns numbers (input and output differ)", () => {
    expect(v.coerce.number()["~standard"].validate("42")).toEqual({ value: 42 });
    const failed = v.coerce.number()["~standard"].validate(42);
    expect("issues" in failed).toBe(true);
  });

  it("exposes input string and output number in the types", () => {
    const schema: StandardSchema<number, string> = v.coerce.number();
    const types: { input: string; output: number } | undefined = schema["~standard"].types;
    expect(types).toBeUndefined();
    const inferred: v.Infer<typeof schema> = 1;
    expect(inferred).toBe(1);
  });
});

describe("standard validate for coerce.boolean", () => {
  it("accepts strings and returns booleans (input and output differ)", () => {
    expect(v.coerce.boolean()["~standard"].validate("on")).toEqual({ value: true });
    expect(v.coerce.boolean()["~standard"].validate("off")).toEqual({ value: false });
    const failed = v.coerce.boolean()["~standard"].validate(true);
    expect("issues" in failed).toBe(true);
  });

  it("exposes input string and output boolean in the types", () => {
    const schema: StandardSchema<boolean, string> = v.coerce.boolean();
    const types: { input: string; output: boolean } | undefined = schema["~standard"].types;
    expect(types).toBeUndefined();
    const inferred: v.Infer<typeof schema> = false;
    expect(inferred).toBe(false);
  });
});

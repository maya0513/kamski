import { describe, expect, it } from "vite-plus/test";
import { v } from "../src/validation/composite.ts";
import { makeSchema } from "../src/validation/schema.ts";

const bare = makeSchema<string>((value) =>
  typeof value === "string"
    ? { ok: true, value }
    : { issues: [{ code: "x", message: "x", path: [] }], ok: false },
);

describe("composite descriptions", () => {
  it("drops descriptions when a member has none", () => {
    expect(v.optional(bare).description).toBeUndefined();
    expect(v.array(bare).description).toBeUndefined();
    expect(v.object({ a: bare }).description).toBeUndefined();
    expect(v.union([bare, v.string()]).description).toBeUndefined();
  });

  it("keeps descriptions with bounds", () => {
    expect(v.array(v.string(), { maxLength: 3, minLength: 1 }).description).toEqual({
      item: { kind: "string" },
      kind: "array",
      maxLength: 3,
      minLength: 1,
    });
    expect(v.file({ maxSize: 10, types: ["image/png"] }).description).toEqual({
      kind: "file",
      maxSize: 10,
      types: ["image/png"],
    });
    expect(v.file().description).toEqual({ kind: "file" });
  });
});

describe("array bounds", () => {
  it("rejects invalid length options", () => {
    expect(() => v.array(v.string(), { minLength: -1 })).toThrow("minLength");
    expect(() => v.array(v.string(), { maxLength: 1.5 })).toThrow("maxLength");
    expect(() => v.array(v.string(), { maxLength: 1, minLength: 2 })).toThrow(
      "minLength must not exceed maxLength",
    );
  });

  it("validates length and items", () => {
    const schema = v.array(v.string(), { maxLength: 2, minLength: 1 });
    expect(schema.run("x").ok).toBe(false);
    expect(schema.run([]).ok).toBe(false);
    expect(schema.run(["a", "b", "c"]).ok).toBe(false);
    expect(schema.run(["a", 1]).ok).toBe(false);
    expect(schema.run(["a"])).toEqual({ ok: true, value: ["a"] });
  });
});

describe("object and union", () => {
  it("rejects custom-prototype shapes", () => {
    const shape = Object.create({ inherited: true }) as Record<string, never>;
    expect(() => v.object(shape)).toThrow("custom prototype");
    const nullProto = Object.assign(Object.create(null) as object, { a: v.string() });
    expect(v.object(nullProto).run({ a: "x" }).ok).toBe(true);
  });

  it("validates objects and unions", () => {
    const schema = v.object({ a: v.string(), b: v.optional(v.number()) });
    expect(schema.run(null).ok).toBe(false);
    expect(schema.run([]).ok).toBe(false);
    expect(schema.run({}).ok).toBe(false);
    expect(schema.run({ a: "x", b: undefined })).toEqual({ ok: true, value: { a: "x" } });
    const either = v.union([v.string(), v.number()]);
    expect(either.run("x")).toEqual({ ok: true, value: "x" });
    expect(either.run(1)).toEqual({ ok: true, value: 1 });
    expect(either.run(true).ok).toBe(false);
    expect(v.optional(v.string()).run(undefined)).toEqual({ ok: true, value: undefined });
  });
});

describe("file", () => {
  const file = {
    arrayBuffer: async () => new ArrayBuffer(0),
    name: "a.png",
    size: 5,
    text: async () => "",
    type: "image/png",
  };

  it("validates file shape, size, and type", () => {
    expect(() => v.file({ maxSize: -1 })).toThrow("maxSize");
    expect(v.file().run(file).ok).toBe(true);
    expect(v.file().run(null).ok).toBe(false);
    expect(v.file().run({ ...file, name: 1 }).ok).toBe(false);
    expect(v.file().run({ ...file, type: 1 }).ok).toBe(false);
    expect(v.file().run({ ...file, size: "5" }).ok).toBe(false);
    expect(v.file().run({ ...file, arrayBuffer: 1 }).ok).toBe(false);
    expect(v.file().run({ ...file, text: 1 }).ok).toBe(false);
    expect(v.file({ maxSize: 4 }).run(file).ok).toBe(false);
    expect(v.file({ types: ["image/jpeg"] }).run(file).ok).toBe(false);
    expect(v.file({ types: ["image/png; charset=utf-8"] }).run(file).ok).toBe(true);
  });
});

describe("validation messages", () => {
  it("renders English templates with params and keeps unknown placeholders", async () => {
    const { formatValidationMessage, validationMessage, validationMessageTemplates } =
      await import("../src/validation/messages.ts");
    expect(validationMessage("required", { field: "name" })).toBe("name is required");
    expect(formatValidationMessage("{field} needs {minLength}", { field: "name" })).toBe(
      "name needs {minLength}",
    );
    expect(validationMessageTemplates.string_too_short).toContain("{minLength}");
    expect(v.array(v.string(), { minLength: 2 }).run(["a"])).toEqual({
      ok: false,
      issues: [
        {
          path: [],
          code: "array_too_short",
          message: "value must contain at least 2 items",
          params: { field: "value", minLength: 2 },
        },
      ],
    });
    expect(v.array(v.string(), { maxLength: 1 }).run(["a", "b"])).toEqual({
      ok: false,
      issues: [
        {
          path: [],
          code: "array_too_long",
          message: "value must contain at most 1 items",
          params: { field: "value", maxLength: 1 },
        },
      ],
    });
  });
});

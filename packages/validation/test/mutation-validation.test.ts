import { describe, expect, it } from "vite-plus/test";
import { makeSchema, v } from "../src/index.ts";
import { mediaEssence } from "../src/media-type.ts";
import { setOwn } from "../src/schema.ts";

function fileValue(size: number, type: string) {
  return {
    arrayBuffer: async () => new ArrayBuffer(0),
    name: "a.txt",
    size,
    text: async () => "",
    type,
  };
}

describe("issue cap", () => {
  it("stops validating array items and object fields at the cap", () => {
    let arrayCalls = 0;
    const failing = makeSchema<string>((_value, path) => {
      arrayCalls += 1;
      return {
        issues: [{ code: "not_a_string", message: "bad", params: {}, path: [...path] }],
        ok: false,
      };
    });
    const arrayResult = v.array(failing).run(Array.from({ length: 150 }, () => "x"));
    expect(arrayResult.ok).toBe(false);
    if (!arrayResult.ok) {
      expect(arrayResult.issues).toHaveLength(100);
    }
    expect(arrayCalls).toBe(100);

    let objectCalls = 0;
    const failingField = makeSchema<string>((_value, path) => {
      objectCalls += 1;
      return {
        issues: [{ code: "not_a_string", message: "bad", params: {}, path: [...path] }],
        ok: false,
      };
    });
    const shape = Object.fromEntries(
        Array.from({ length: 150 }, (_, index) => [`field${index}`, failingField]),
      ),
      value = Object.fromEntries(Array.from({ length: 150 }, (_, index) => [`field${index}`, "x"])),
      objectResult = v.object(shape).run(value);
    expect(objectResult.ok).toBe(false);
    if (!objectResult.ok) {
      expect(objectResult.issues).toHaveLength(100);
    }
    expect(objectCalls).toBe(100);
  });
});

describe("descriptions", () => {
  it("keeps declared array, string, union, and file details", () => {
    expect(v.array(v.string(), { maxLength: 5, minLength: 1 }).description).toEqual({
      item: { kind: "string" },
      kind: "array",
      maxLength: 5,
      minLength: 1,
    });
    expect(v.array(v.string()).description).toEqual({
      item: { kind: "string" },
      kind: "array",
    });
    expect(v.string({ maxLength: 5, minLength: 1, pattern: /^a+$/u }).description).toEqual({
      kind: "string",
      maxLength: 5,
      minLength: 1,
      pattern: "^a+$",
    });
    expect(v.union([v.string(), v.number()]).description).toEqual({
      kind: "union",
      options: [{ kind: "string" }, { kind: "number" }],
    });
    expect(v.file({ maxSize: 10, types: ["text/plain", "image/png"] }).description).toEqual({
      kind: "file",
      maxSize: 10,
      types: ["text/plain", "image/png"],
    });
  });
});

describe("option declarations", () => {
  it("accepts zero and equal bounds and names invalid options", () => {
    expect(v.string({ maxLength: 0, minLength: 0 }).run("")).toEqual({ ok: true, value: "" });
    expect(v.array(v.string(), { maxLength: 1, minLength: 1 }).run(["a"])).toEqual({
      ok: true,
      value: ["a"],
    });
    expect(v.number({ max: 1, min: 1 }).run(1)).toEqual({ ok: true, value: 1 });
    expect(() => v.array(v.string(), { minLength: -1 })).toThrow(
      "v.array minLength must be a non-negative integer",
    );
    expect(() => v.array(v.string(), { maxLength: 1, minLength: 2 })).toThrow(
      "v.array minLength must not exceed maxLength",
    );
    expect(() => v.string({ minLength: -1 })).toThrow(
      "v.string minLength must be a non-negative integer",
    );
    expect(() => v.number({ min: Number.NaN })).toThrow("v.number min must be finite");
    expect(() => v.number({ max: Number.POSITIVE_INFINITY })).toThrow(
      "v.number max must be finite",
    );
    expect(() => v.number({ max: 1, min: 2 })).toThrow("v.number min must not exceed max");
    expect(() => v.literal(Number.NaN)).toThrow("v.literal number must be finite");
  });

  it("preserves stateful pattern state across checks", () => {
    const global = /^a+$/gu;
    global.lastIndex = 1;
    const schema = v.string({ pattern: global });
    expect(schema.run("aaa")).toEqual({ ok: true, value: "aaa" });
    expect(global.lastIndex).toBe(1);
    expect(schema.run("b").ok).toBe(false);
    expect(global.lastIndex).toBe(1);
    const sticky = /^a+$/uy;
    sticky.lastIndex = 1;
    expect(v.string({ pattern: sticky }).run("aaa")).toEqual({ ok: true, value: "aaa" });
    expect(sticky.lastIndex).toBe(1);
  });
});

describe("file and media values", () => {
  it("accepts the exact size limit and names issue params", () => {
    const schema = v.file({ maxSize: 10, types: ["text/plain", "image/png"] });
    expect(schema.run(fileValue(10, "text/plain; charset=utf-8")).ok).toBe(true);
    const tooLarge = schema.runAt(fileValue(11, "text/plain"), ["upload"]);
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      expect(tooLarge.issues[0]?.params).toEqual({ field: "upload", maxSize: 10 });
    }
    const wrongType = schema.runAt(fileValue(1, "application/pdf"), ["upload"]);
    expect(wrongType.ok).toBe(false);
    if (!wrongType.ok) {
      expect(wrongType.issues[0]?.params).toEqual({
        field: "upload",
        types: "text/plain, image/png",
      });
      expect(wrongType.issues[0]?.message).toContain("text/plain, image/png");
    }
    const notFile = schema.runAt("nope", ["upload"]);
    expect(notFile.ok).toBe(false);
    if (!notFile.ok) {
      expect(notFile.issues[0]?.params).toEqual({ field: "upload" });
    }
  });

  it("normalizes media essences", () => {
    expect(mediaEssence("application/json")).toBe("application/json");
    expect(mediaEssence(" Text/Plain ; charset=utf-8")).toBe("text/plain");
    expect(mediaEssence(null)).toBe("");
  });
});

describe("setOwn", () => {
  it("defines __proto__ as a writable enumerable configurable key", () => {
    const record: Record<string, unknown> = {};
    setOwn(record, "__proto__", 1);
    expect(Object.hasOwn(record, "__proto__")).toBe(true);
    expect(Object.keys(record)).toEqual(["__proto__"]);
    record["__proto__"] = 2;
    expect(record["__proto__"]).toBe(2);
    expect(Reflect.deleteProperty(record, "__proto__")).toBe(true);
    setOwn(record, "plain", 3);
    expect(record.plain).toBe(3);
  });
});

describe("description key presence", () => {
  it("omits undeclared length keys entirely", () => {
    const description = v.array(v.string()).description as Record<string, unknown>;
    expect(Object.hasOwn(description, "minLength")).toBe(false);
    expect(Object.hasOwn(description, "maxLength")).toBe(false);
  });
});

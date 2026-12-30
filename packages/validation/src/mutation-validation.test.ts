import { describe, expect, it } from "vite-plus/test";
import { makeSchema, v } from "./index.ts";
import { mediaEssence } from "./media-type.ts";
import { appendIssues, setOwn, type Issue } from "./schema.ts";

function capIssue(code: string): Issue {
  return { code, message: code, path: [] };
}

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
    expect(v.array(v.string(), { minLength: 1 }).run(["a", "b"])).toEqual({
      ok: true,
      value: ["a", "b"],
    });
    expect(v.string({ maxLength: 5 }).run("abc")).toEqual({ ok: true, value: "abc" });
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

describe("declared file types and file values", () => {
  it("rejects media types with characters outside the type and subtype", () => {
    expect(() => v.file({ types: ["?image/png"] })).toThrow(
      'v.file types entry "?image/png" must be a concrete media type such as "image/png"',
    );
    expect(() => v.file({ types: ["image/png?"] })).toThrow(
      'v.file types entry "image/png?" must be a concrete media type such as "image/png"',
    );
  });

  it("rejects a function carrying file fields and accepts an empty file at a zero limit", () => {
    const callable = Object.assign(() => undefined, {
      arrayBuffer: async () => new ArrayBuffer(0),
      size: 1,
      text: async () => "",
      type: "text/plain",
    });
    Object.defineProperty(callable, "name", { value: "a.txt" });
    expect(v.file().run(callable).ok).toBe(false);
    expect(v.file({ maxSize: 0 }).run(fileValue(0, "text/plain")).ok).toBe(true);
  });
});

describe("object fields", () => {
  it("does not read inherited properties as declared fields", () => {
    const schema = v.object({ name: v.optional(v.string()) });
    expect(schema.run(Object.create({ name: "inherited" }))).toEqual({ ok: true, value: {} });
  });
});

describe("scalar length", () => {
  it("counts line breaks and astral characters as one character each", () => {
    expect(v.string({ maxLength: 2 }).run("a\nb").ok).toBe(false);
    expect(v.string({ maxLength: 1 }).run("\u{20BB7}")).toEqual({
      ok: true,
      value: "\u{20BB7}",
    });
  });
});

describe("coerced numbers", () => {
  it("reads multi-digit fractions and signed multi-digit exponents", () => {
    expect(v.coerce.number().run("1.23")).toEqual({ ok: true, value: 1.23 });
    expect(v.coerce.number().run(".23")).toEqual({ ok: true, value: 0.23 });
    expect(v.coerce.number().run("1e+12")).toEqual({ ok: true, value: 1_000_000_000_000 });
  });

  it("names v.coerce.number in option errors", () => {
    expect(() => v.coerce.number({ min: Number.NaN })).toThrow(
      "v.coerce.number min must be finite",
    );
  });
});

describe("appendIssues bounds", () => {
  it("adds nothing past the cap and fills only up to the cap", () => {
    const over = Array.from({ length: 101 }, (_, index) => capIssue(`over-${index}`));
    const capped = appendIssues(over, [capIssue("next-a"), capIssue("next-b")]);
    expect(capped).toHaveLength(101);
    expect(capped.at(-1)?.code).toBe("over-100");
    const under = Array.from({ length: 90 }, (_, index) => capIssue(`under-${index}`));
    const filled = appendIssues(
      under,
      Array.from({ length: 20 }, (_, index) => capIssue(`fill-${index}`)),
    );
    expect(filled).toHaveLength(100);
    expect(filled.at(-1)?.code).toBe("fill-9");
  });
});

import { describe, expect, it } from "vite-plus/test";
import { formatValidationMessage, v, validationMessage } from "./index.ts";

function fileValue(size: number, type: string) {
  return {
    arrayBuffer: async () => new ArrayBuffer(0),
    name: "a.txt",
    size,
    text: async () => "",
    type,
  };
}

describe("file declaration", () => {
  it("rejects empty, malformed, and wildcard type lists", () => {
    expect(() => v.file({ types: [] })).toThrow("types");
    expect(() => v.file({ types: ["plain"] })).toThrow("plain");
    expect(() => v.file({ types: ["text/"] })).toThrow("text/");
    expect(() => v.file({ types: ["image/*"] })).toThrow("image/*");
    expect(() => v.file({ types: ["/png"] })).toThrow("/png");
  });

  it("normalizes and deduplicates declared types", () => {
    expect(v.file({ types: [" Text/Plain; charset=utf-8 ", "text/plain"] }).description).toEqual({
      kind: "file",
      types: ["text/plain"],
    });
  });

  it("reports size and type violations together", () => {
    const result = v
      .file({ maxSize: 1, types: ["text/plain"] })
      .run(fileValue(2, "image/jpeg"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((issue) => issue.code)).toEqual([
        "file_too_large",
        "invalid_file_type",
      ]);
    }
  });

  it("rejects negative and fractional sizes as not_a_file", () => {
    for (const size of [-1, 1.5]) {
      const result = v.file().run(fileValue(size, "text/plain"));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues[0]?.code).toBe("not_a_file");
      }
    }
  });
});

describe("declaration snapshots", () => {
  it("rejects an empty union", () => {
    expect(() => v.union([])).toThrow("union");
  });

  it("keeps descriptions unchanged when the returned value is mutated", () => {
    const schema = v.object({ name: v.string({ minLength: 2 }) });
    const description = schema.description as { shape: Record<string, unknown> };
    try {
      description.shape["name"] = { kind: "number" };
    } catch {
      expect(schema.description).toEqual({
        kind: "object",
        shape: { name: { kind: "string", minLength: 2 } },
      });
    }
    expect(schema.description).toEqual({
      kind: "object",
      shape: { name: { kind: "string", minLength: 2 } },
    });
    expect(schema.run({ name: "ab" }).ok).toBe(true);
  });
});

describe("coerce and length reading", () => {
  it("rejects overflow and non-decimal numeric strings", () => {
    for (const bad of ["1e999", "0x10", "1_000", "NaN", "-Infinity", ".", "+"]) {
      const result = v.coerce.number().run(bad);
      expect(result.ok, bad).toBe(false);
      if (!result.ok) {
        expect(result.issues[0]?.code).toBe("not_a_number");
      }
    }
    expect(v.coerce.number().run(".5")).toEqual({ ok: true, value: 0.5 });
    expect(v.coerce.number().run("+2")).toEqual({ ok: true, value: 2 });
    expect(v.coerce.number().run("1e3")).toEqual({ ok: true, value: 1000 });
  });

  it("counts string length in Unicode scalar values", () => {
    expect(v.string({ minLength: 3 }).run("a\u{1f600}b").ok).toBe(true);
    expect(v.string({ maxLength: 2 }).run("a\u{1f600}b").ok).toBe(false);
  });
});

describe("message catalog lookup", () => {
  it("returns undefined for an unknown code", () => {
    expect(validationMessage("no_such_code", { field: "x" })).toBeUndefined();
  });

  it("renders array params joined and other params as JSON", () => {
    expect(
      formatValidationMessage("{types} {max} {flag}", {
        flag: true,
        max: 2,
        types: ["text/plain", "image/png"],
      }),
    ).toBe("text/plain, image/png 2 true");
  });
});

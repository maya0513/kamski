import { describe, expect, it } from "vite-plus/test";
import { assertPositiveInteger } from "../src/assert.ts";
import { isHttpToken } from "../src/http-token.ts";
import { errorMessage, unknownKeyOf } from "../src/error.ts";
import { isRecord } from "../src/record.ts";

describe("isRecord", () => {
  it("accepts plain objects only", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord("x")).toBe(false);
  });
});

describe("isHttpToken", () => {
  it("accepts RFC token characters and rejects separators and empty names", () => {
    expect(isHttpToken("x-csrf-token")).toBe(true);
    expect(isHttpToken("kamski_session")).toBe(true);
    expect(isHttpToken("")).toBe(false);
    expect(isHttpToken("bad header")).toBe(false);
    expect(isHttpToken("a:b")).toBe(false);
    expect(isHttpToken("a;b")).toBe(false);
  });
});

describe("assertPositiveInteger", () => {
  it("accepts positive integers and rejects zero, negatives, and fractions", () => {
    expect(() => {
      assertPositiveInteger("limit", 1);
    }).not.toThrow();
    for (const value of [0, -1, 1.5, Number.NaN]) {
      expect(() => {
        assertPositiveInteger("limit", value);
      }).toThrow("limit must be a positive integer");
    }
  });
});

describe("errorMessage and unknownKeyOf", () => {
  it("reads Error messages and stringifies other values", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("plain")).toBe("plain");
    expect(errorMessage(42)).toBe("42");
  });

  it("finds the first unknown key for set and array known lists", () => {
    expect(unknownKeyOf({ a: 1, b: 2 }, new Set(["a"]))).toBe("b");
    expect(unknownKeyOf({ a: 1 }, ["a"])).toBeUndefined();
    expect(unknownKeyOf({ a: 1, c: 3 }, ["a"])).toBe("c");
  });
});

import { describe, expect, it } from "vite-plus/test";
import { isHttpToken } from "../src/http-token.ts";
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

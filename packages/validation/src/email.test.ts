import { describe, expect, it } from "vite-plus/test";
import { v } from "./index.ts";

describe("v.email", () => {
  it("accepts plain, plus-addressed, and international addresses unchanged", () => {
    for (const value of [
      "ren@corner-shop.example",
      "Ren+shop@Corner-Shop.Example",
      "first.last+tag@sub.domain.example",
      "ren@xn--bcher-kva.example",
      "れん@例え.テスト",
      "a@b.co",
      `${"a".repeat(64)}@example.com`,
      `ren@${"b".repeat(63)}.com`,
      `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`,
    ]) {
      expect(v.email().run(value)).toEqual({ ok: true, value });
    }
  });

  it("describes itself as a string with the email format", () => {
    expect(v.email().description).toEqual({ format: "email", kind: "string", maxLength: 254 });
  });

  it("rejects non-strings as not_a_string", () => {
    expect(v.email().run(42)).toEqual({
      ok: false,
      issues: [
        {
          code: "not_a_string",
          message: "value must be a string",
          params: { field: "value" },
          path: [],
        },
      ],
    });
  });

  it("rejects malformed addresses without trimming or lowercasing them first", () => {
    for (const value of [
      "",
      "ren",
      "ren.example.com",
      "ren@",
      "@example.com",
      "ren@@example.com",
      "ren@example",
      "ren@example.c",
      "ren@example.123",
      "ren@example.1ab",
      "ren@example.ab1",
      "ren@-example.com",
      "ren@example-.com",
      "ren@example..com",
      "ren@.example.com",
      "ren@example.com.",
      ".ren@example.com",
      "ren.@example.com",
      "ren..shop@example.com",
      "ren shop@example.com",
      " ren@example.com",
      "ren@example.com ",
      '"ren shop"@example.com',
      "ren@[127.0.0.1]",
      `${"a".repeat(65)}@example.com`,
      `ren@${"a".repeat(64)}.com`,
      `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}.com`,
    ]) {
      expect(v.email().run(value), value).toEqual({
        ok: false,
        issues: [
          {
            code: "invalid_email",
            message: "value must be an email address",
            params: { field: "value" },
            path: [],
          },
        ],
      });
    }
  });

  it("reports the field name inside an object", () => {
    expect(v.object({ email: v.email() }).run({ email: "nope" })).toEqual({
      ok: false,
      issues: [
        {
          code: "invalid_email",
          message: "email must be an email address",
          params: { field: "email" },
          path: ["email"],
        },
      ],
    });
  });
});

describe("v.email octet limits", () => {
  it("counts the local part limit in octets, not characters", () => {
    const within = `${"\u3042".repeat(21)}@example.jp`;
    expect(v.email().run(within)).toEqual({ ok: true, value: within });
    expect(v.email().run(`${"\u3042".repeat(22)}@example.jp`).ok).toBe(false);
    const mixed = `${"a".repeat(62)}\u3042@example.jp`;
    expect(v.email().run(mixed).ok).toBe(false);
  });

  it("counts domain label limits in octets, not characters", () => {
    const within = `ren@${"\u3042".repeat(21)}.jp`;
    expect(v.email().run(within)).toEqual({ ok: true, value: within });
    expect(v.email().run(`ren@${"\u3042".repeat(22)}.jp`).ok).toBe(false);
  });

  it("counts the whole address limit in octets", () => {
    const address = `${"\u3042".repeat(21)}@${"\u3044".repeat(21)}.${"\u3046".repeat(21)}.${"\u3048".repeat(21)}.jp`;
    expect(address.length).toBeLessThan(254);
    expect(v.email().run(address).ok).toBe(false);
  });
});

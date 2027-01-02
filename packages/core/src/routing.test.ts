import { describe, expect, it } from "vite-plus/test";
import {
  arrayFieldKeys,
  canonicalPathname,
  matchSegments,
  queryRecord,
  requestUrlParts,
  splitPath,
} from "./routing/match.ts";
import {
  isSafeReturnPath,
  optionalReturnPath,
  parsePath,
  safeReturnPath,
  signInPath,
  withReturnPath,
} from "./routing/path.ts";
import { v, makeSchema } from "@kamski-js/validation";

describe("canonicalPathname", () => {
  it("collapses trailing and consecutive slashes and keeps raw segments", () => {
    expect(canonicalPathname("/")).toBe("/");
    expect(canonicalPathname("//")).toBe("/");
    expect(canonicalPathname("/about/")).toBe("/about");
    expect(canonicalPathname("//about//team/")).toBe("/about/team");
    expect(canonicalPathname("/files/a%2Fb/")).toBe("/files/a%2Fb");
    expect(canonicalPathname("/about")).toBe("/about");
  });
});

describe("parsePath", () => {
  it("parses static, param, and rest segments", () => {
    expect(parsePath("/")).toEqual([]);
    expect(parsePath("/items/[id]/[...rest]")).toEqual([
      { kind: "static", value: "items" },
      { kind: "param", name: "id" },
      { kind: "rest", name: "rest" },
    ]);
  });

  it("rejects malformed paths", () => {
    expect(() => parsePath("items")).toThrow('path must start with "/"');
    expect(() => parsePath("/[1bad]")).toThrow("must start with a letter or underscore");
    expect(() => parsePath("/[...1bad]")).toThrow("must start with a letter or underscore");
    expect(() => parsePath("/[id]/[id]")).toThrow("appears more than once");
    expect(() => parsePath("/[rest]/[...rest]")).toThrow("appears more than once");
    expect(() => parsePath("/a[b")).toThrow("is malformed");
    expect(() => parsePath("/a]b")).toThrow("is malformed");
    expect(() => parsePath("/[...rest]/tail")).toThrow("must be the last segment");
  });
});

describe("splitPath", () => {
  it("splits and decodes segments", () => {
    expect(splitPath("/")).toEqual([]);
    expect(splitPath("/items/a%20b/")).toEqual(["items", "a b"]);
    expect(splitPath("//items//x")).toEqual(["items", "x"]);
  });

  it("keeps broken escapes as written", () => {
    expect(splitPath("/items/%zz")).toEqual(["items", "%zz"]);
    expect(splitPath("/items/%E0%A4%A")).toEqual(["items", "%E0%A4%A"]);
    expect(splitPath("/items/%E0%A4%41")).toEqual(["items", "%E0%A4%41"]);
  });
});

describe("matchSegments", () => {
  it("matches static and param segments", () => {
    const pattern = parsePath("/items/[id]");
    expect(matchSegments(pattern, ["items", "42"])).toEqual({ id: "42" });
    expect(matchSegments(pattern, ["items"])).toBeNull();
    expect(matchSegments(pattern, ["other", "42"])).toBeNull();
    expect(matchSegments(pattern, ["items", "42", "extra"])).toBeNull();
    expect(matchSegments(parsePath("/items"), ["items"])).toEqual({});
  });

  it("matches rest segments including the empty rest", () => {
    const pattern = parsePath("/files/[...path]");
    expect(matchSegments(pattern, ["files", "a", "b"])).toEqual({ path: ["a", "b"] });
    expect(matchSegments(pattern, ["files"])).toEqual({ path: [] });
    expect(matchSegments(pattern, ["files", "a/b"])).toEqual({ path: ["a/b"] });
  });

  it("rejects control characters in params and rest parts", () => {
    expect(matchSegments(parsePath("/items/[id]"), ["items", "ab"])).toBeNull();
    expect(matchSegments(parsePath("/files/[...path]"), ["files", "a", "b"])).toBeNull();
  });
});

describe("arrayFieldKeys and queryRecord", () => {
  it("finds array fields through optional and union wrappers", () => {
    const stringArray = v.array(v.string());
    const schema = v.object({
      plain: v.string(),
      tags: stringArray,
      maybe: v.optional(stringArray),
      either: v.union([stringArray, v.string()]),
      other: v.union([v.string(), v.number()]),
    });
    expect([...arrayFieldKeys(schema)].toSorted()).toEqual(["either", "maybe", "tags"]);
  });

  it("answers an empty set for non-object and array-free schemas", () => {
    expect(arrayFieldKeys(v.string()).size).toBe(0);
    const plainObject = v.object({ a: v.string() });
    expect(arrayFieldKeys(plainObject).size).toBe(0);
    const bare = makeSchema<string>((value) =>
      typeof value === "string" ? { ok: true, value } : { issues: [], ok: false },
    );
    expect(arrayFieldKeys(bare).size).toBe(0);
  });

  it("collects repeated array keys and keeps the first scalar value", () => {
    const search = "?tag=a&tag=b&x=1&x=2";
    expect(queryRecord(search, new Set(["tag"]))).toEqual({ tag: ["a", "b"], x: "1" });
    expect(queryRecord(search)).toEqual({ tag: "a", x: "1" });
    expect(queryRecord("")).toEqual({});
  });
});

describe("requestUrlParts", () => {
  it("matches URL pathname and search for serialized request urls", () => {
    const raws = [
      "http://localhost:3000/users/42?tab=posts&page=2",
      "https://example.com/shops/1/orders",
      "https://example.com:8443/a/b/c?x=1&x=2&y=hello%20world",
      "http://[::1]:8080/health",
      "https://example.com/",
      "https://example.com/search?q=a+b&tag=x&tag=y&filter=%E3%81%82",
      "http://user:pass@example.com/account?next=%2Fhome",
      "ws://example.com/socket?room=1",
      "wss://example.com/socket",
      "http://example.com/a%2Fb/%E3%81%82?x=%3F%23",
      "http://example.com/path#section",
      "http://example.com/path?x=1#section?y=2",
      "http://example.com/path#section?y=2",
      "http://example.com/?q=\\",
    ];
    for (const raw of raws) {
      const url = new URL(raw);
      expect(requestUrlParts(raw)).toEqual({ pathname: url.pathname, search: url.search });
    }
  });

  it("falls back to URL parsing outside the serialized special-scheme shape", () => {
    const raws = [
      "http://example.com",
      "http://example.com?x=1",
      "http://example.com#top/path",
      "http:///path",
      String.raw`http://host\x/path`,
      "ftp://example.com/file.txt?x=1",
      "custom://example.com/path?x=1",
      "HTTP://EXAMPLE.COM/Path?x=1",
    ];
    for (const raw of raws) {
      const url = new URL(raw);
      expect(requestUrlParts(raw)).toEqual({ pathname: url.pathname, search: url.search });
    }
  });
});

describe("return paths", () => {
  it("accepts same-origin absolute paths", () => {
    expect(isSafeReturnPath("/app/bookings/booking-1?tab=all#top")).toBe(true);
    expect(isSafeReturnPath("/")).toBe(true);
  });

  it("rejects external, relative, and control-character values", () => {
    for (const value of [
      "https://evil.example/app",
      "//evil.example/app",
      "app/bookings",
      "",
      "/app bookings",
      String.raw`/app\bookings`,
      "/app\u0001bookings",
      "/app\u007Fbookings",
      null,
      undefined,
      42,
    ]) {
      expect(isSafeReturnPath(value)).toBe(false);
    }
  });

  it("falls back for unsafe values and validates the fallback", () => {
    expect(safeReturnPath("/app/halls", "/login")).toBe("/app/halls");
    expect(safeReturnPath("https://evil.example", "/app/halls")).toBe("/app/halls");
    expect(safeReturnPath(null, "/app/halls")).toBe("/app/halls");
    expect(safeReturnPath(undefined, "/app/halls")).toBe("/app/halls");
    expect(() => safeReturnPath("/app", "https://evil.example")).toThrow(
      "return path fallback must be a same-origin path",
    );
  });

  it("attaches the return path once and keeps existing query and hash", () => {
    expect(withReturnPath("/login", "/app/bookings/booking-1")).toBe(
      "/login?next=%2Fapp%2Fbookings%2Fbooking-1",
    );
    expect(withReturnPath("/ja/login?from=nav#top", "/ja/app/bookings?tab=all")).toBe(
      "/ja/login?from=nav&next=%2Fja%2Fapp%2Fbookings%3Ftab%3Dall#top",
    );
    expect(withReturnPath("/login?next=%2Fapp%2Fhalls", "/app/bookings")).toBe(
      "/login?next=%2Fapp%2Fhalls",
    );
  });

  it("answers an optional return path only for safe values", () => {
    expect(optionalReturnPath("/app/halls")).toBe("/app/halls");
    expect(optionalReturnPath("https://evil.example")).toBeUndefined();
    expect(optionalReturnPath(null)).toBeUndefined();
    expect(optionalReturnPath(undefined)).toBeUndefined();
  });

  it("builds a sign-in path carrying the current path and query", () => {
    expect(signInPath("/login", "/app/bookings")).toBe("/login?next=%2Fapp%2Fbookings");
    expect(signInPath("/ja/login", "/ja/app/bookings", new URLSearchParams("tab=all"))).toBe(
      "/ja/login?next=%2Fja%2Fapp%2Fbookings%3Ftab%3Dall",
    );
    expect(signInPath("/login", "/app/bookings", "?tab=all")).toBe(
      "/login?next=%2Fapp%2Fbookings%3Ftab%3Dall",
    );
    expect(signInPath("/login", "/app/bookings?from=nav", "tab=all")).toBe(
      "/login?next=%2Fapp%2Fbookings%3Ffrom%3Dnav%26tab%3Dall",
    );
    expect(signInPath("/login", "/app/bookings", new URLSearchParams())).toBe(
      "/login?next=%2Fapp%2Fbookings",
    );
  });

  it("leaves the path alone for unsafe or same-page return paths", () => {
    expect(withReturnPath("/login", "https://evil.example/app")).toBe("/login");
    expect(withReturnPath("/login", "/login?next=%2Fapp")).toBe("/login");
    expect(() => withReturnPath("https://evil.example/login", "/app")).toThrow(
      "path must be a same-origin path",
    );
  });
});

describe("routing edges", () => {
  it("rejects a non-string path and empty segments", () => {
    expect(() => parsePath(42 as never)).toThrow("path must be a string");
    expect(() => parsePath("/a//b")).toThrow("must not be empty");
  });
});

describe("prototype-named params and query keys", () => {
  it("keeps a __proto__ path param as an own property", () => {
    const params = matchSegments(parsePath("/items/[__proto__]"), ["items", "hello"]);
    expect(params).not.toBeNull();
    expect(Object.hasOwn(params ?? {}, "__proto__")).toBe(true);
    expect(params?.["__proto__"]).toBe("hello");
    expect(Object.getPrototypeOf(params)).toBe(Object.prototype);
    expect(JSON.stringify(params)).toBe('{"__proto__":"hello"}');
  });

  it("keeps a __proto__ rest param without replacing the prototype", () => {
    const params = matchSegments(parsePath("/files/[...__proto__]"), ["files", "a", "b"]);
    expect(Object.hasOwn(params ?? {}, "__proto__")).toBe(true);
    expect(params?.["__proto__"]).toEqual(["a", "b"]);
    expect(Object.getPrototypeOf(params)).toBe(Object.prototype);
  });

  it("keeps constructor and toString params as own properties", () => {
    const params = matchSegments(parsePath("/[constructor]/[toString]"), ["a", "b"]);
    expect(params?.["constructor"]).toBe("a");
    expect(params?.["toString"]).toBe("b");
    expect(Object.keys(params ?? {}).toSorted()).toEqual(["constructor", "toString"]);
  });

  it("collects repeated __proto__ query values into an own array", () => {
    const record = queryRecord(
      "?__proto__=x&__proto__=y&toString=z&toString=w",
      new Set(["__proto__", "toString"]),
    );
    expect(Object.hasOwn(record, "__proto__")).toBe(true);
    expect(record["__proto__"]).toEqual(["x", "y"]);
    expect(record["toString"]).toEqual(["z", "w"]);
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
    const single = queryRecord("?__proto__=x");
    expect(single["__proto__"]).toBe("x");
    expect(Object.getPrototypeOf(single)).toBe(Object.prototype);
  });
});

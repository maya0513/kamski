import { describe, expect, it } from "vite-plus/test";
import { applyStaticHeaders } from "../src/routing/security-headers.ts";
import { deserialize, serialize } from "../src/serializer.ts";
import { MIME_TYPES } from "../src/server/static-files.ts";

describe("static content types", () => {
  it("names the html and svg content types exactly", () => {
    expect(MIME_TYPES[".html"]).toBe("text/html; charset=utf-8");
    expect(MIME_TYPES[".svg"]).toBe("image/svg+xml");
  });
});

describe("static header rules", () => {
  it("matches rules against both the asset path and the pathname", () => {
    const response = applyStaticHeaders({
      assetPath: "assets/app.css",
      csp: undefined,
      pathname: "/styles",
      response: new Response("x", { headers: { "content-type": "text/css" } }),
      rules: [
        {
          detach: [],
          headers: [["x-asset", "yes"]],
          pattern: "/assets/*",
        },
        {
          detach: [],
          headers: [["x-path", "yes"]],
          pattern: "/styles",
        },
      ],
    });
    expect(response.headers.get("x-asset")).toBe("yes");
    expect(response.headers.get("x-path")).toBe("yes");
  });

  it("substitutes every named placeholder in a header pattern", () => {
    const response = applyStaticHeaders({
      csp: undefined,
      pathname: "/en/docs/intro",
      response: new Response("x", { headers: { "content-type": "text/html" } }),
      rules: [
        {
          detach: [],
          headers: [["x-route", ":locale/:page"]],
          pattern: "/:locale/docs/:page",
        },
      ],
    });
    expect(response.headers.get("x-route")).toBe("en/intro");
  });
});

describe("serializer encoded forms", () => {
  it("rejects odd flat item lists and defines __proto__ as data", () => {
    expect(() => deserialize('["obj2",0,["a"]]')).toThrow();
    const value = deserialize('["obj2",0,["__proto__",1,"a",2]]') as Record<string, unknown>;
    expect(Object.getOwnPropertyDescriptor(value, "__proto__")).toEqual({
      configurable: true,
      enumerable: true,
      value: 1,
      writable: true,
    });
    expect(Object.keys(value)).toEqual(["__proto__", "a"]);
  });

  it("keeps non-plain values out of the plain json form", () => {
    const decoded = deserialize(serialize({ when: new Date(0) })) as { when: unknown };
    expect(decoded.when).toBeInstanceOf(Date);
  });
});

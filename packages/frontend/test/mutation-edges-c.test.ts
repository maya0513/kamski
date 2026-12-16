import { describe, expect, it } from "vite-plus/test";
import {
  applyStaticHeaders,
  headersFileRules,
  htmlHeaders,
  parseHeadersFile,
  redirectHeaders,
  textHeaders,
  type StaticHeaderRule,
} from "../src/routing/security-headers.ts";

describe("security header exact values", () => {
  it("renders html, text, and redirect headers exactly", () => {
    expect(htmlHeaders()).toEqual({
      "cache-control": "private, no-store",
      "content-type": "text/html; charset=utf-8",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
    });
    expect(textHeaders()).toEqual({
      "cache-control": "private, no-store",
      "content-type": "text/plain; charset=utf-8",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
    });
    expect(redirectHeaders("/next")).toEqual({
      "cache-control": "private, no-store",
      location: "/next",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
    });
  });

  it("renders the headers file rules exactly", () => {
    expect(headersFileRules()).toEqual([
      {
        headers: [
          ["Referrer-Policy", "same-origin"],
          ["X-Content-Type-Options", "nosniff"],
        ],
        pattern: "/*",
      },
      { headers: [["X-Frame-Options", "SAMEORIGIN"]], pattern: "/*.html" },
      { headers: [["Content-Security-Policy", "sandbox"]], pattern: "/*.svg" },
      { headers: [["Cache-Control", "public, max-age=3600"]], pattern: "/assets/*" },
      {
        headers: [["Cache-Control", "public, max-age=31536000, immutable"]],
        pattern: "/assets/shared-*.js",
      },
    ]);
  });
});

describe("headers file parsing edges", () => {
  it("keeps headers after a blank line on the same rule", () => {
    expect(parseHeadersFile("/a\n  X-A: 1\n\n  X-B: 2\n")).toEqual([
      {
        detach: [],
        headers: [
          ["X-A", "1"],
          ["X-B", "2"],
        ],
        pattern: "/a",
      },
    ]);
  });

  it("treats a pattern containing a space as a pattern", () => {
    expect(parseHeadersFile("/a b\n  X-A: 1\n")).toEqual([
      { detach: [], headers: [["X-A", "1"]], pattern: "/a b" },
    ]);
  });

  it("ignores a header line with an empty name and trims names", () => {
    expect(parseHeadersFile("/a\n  : value\n  X-A : 1\n")).toEqual([
      { detach: [], headers: [["X-A", "1"]], pattern: "/a" },
    ]);
  });

  it("keeps a detach-only rule", () => {
    expect(parseHeadersFile("/a\n  ! X-A\n")).toEqual([
      { detach: ["X-A"], headers: [], pattern: "/a" },
    ]);
  });
});

function apply(rules: StaticHeaderRule[], pathname: string, assetPath?: string): Response {
  return applyStaticHeaders({
    ...(assetPath === undefined ? {} : { assetPath }),
    csp: undefined,
    pathname,
    response: new Response(null),
    rules,
  });
}

describe("applyStaticHeaders edges", () => {
  it("does not invent a content type", () => {
    const response = apply([], "/a.txt");
    expect(response.headers.get("content-type")).toBeNull();
  });

  it("substitutes named pattern captures into header values", () => {
    const response = apply(
      [{ detach: [], headers: [["X-Name", "hello-:name"]], pattern: "/users/:name" }],
      "/users/alice",
    );
    expect(response.headers.get("x-name")).toBe("hello-alice");
  });

  it("matches rules against both the asset path and the pathname", () => {
    const response = apply(
      [
        { detach: [], headers: [["X-Asset", "yes"]], pattern: "/assets/app.js" },
        { detach: [], headers: [["X-Page", "yes"]], pattern: "/app" },
      ],
      "/app",
      "assets/app.js",
    );
    expect(response.headers.get("x-asset")).toBe("yes");
    expect(response.headers.get("x-page")).toBe("yes");
  });

  it("does not match an undefined asset path as a target", () => {
    const response = apply(
      [{ detach: [], headers: [["X-Bad", "yes"]], pattern: "/undefined" }],
      "/app",
    );
    expect(response.headers.get("x-bad")).toBeNull();
  });
});

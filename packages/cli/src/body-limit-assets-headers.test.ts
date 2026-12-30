import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { assertRequiredAssets } from "./build/build-helpers.ts";
import { bodyLimitNotes, type DiscoveryEndpoint } from "./build/client-module.ts";
import { backendSource } from "./build/generated-sources.ts";
import {
  applyStaticHeaders,
  parseHeadersFile,
  resolveConfig,
  type StaticHeaderRule,
} from "@kamski-js/frontend/internal";

function apply(response: Response, pathname: string, csp: string | undefined): Response {
  return applyStaticHeaders({ csp, pathname, response, rules: [] });
}

function applyRules(
  response: Response,
  pathname: string,
  rules: readonly StaticHeaderRule[],
): Response {
  return applyStaticHeaders({ csp: "default-src 'self'", pathname, response, rules });
}

function discoveryEp(declaredFileBytes: number | null | undefined): DiscoveryEndpoint {
  return {
    csrfCookieName: null,
    declaration: {
      auth: { kind: "public" },
      body: {
        description:
          declaredFileBytes === undefined
            ? null
            : {
                kind: "object",
                shape: {
                  upload:
                    declaredFileBytes === null
                      ? { kind: "file" }
                      : { kind: "file", maxSize: declaredFileBytes },
                },
              },
        kind: "multipart",
      },
      cors: null,
      errors: [],
      idempotency: null,
      input: { headers: null, params: null, query: null },
      invalidates: { kind: "none", templates: [] },
      method: "POST",
      output: { description: null, kind: "json" },
      path: "/api/posts",
      rateLimits: [],
      responseHeaders: {},
      status: 200,
      formResponse: null,
      transport: ["fetch"],
      webhook: null,
    },
    file: "posts.ts",
  };
}

describe("maxBodyBytes and requiredAssets config", () => {
  it("accepts and normalizes the declarations", () => {
    const config = resolveConfig({ maxBodyBytes: 10_000_000, requiredAssets: ["./style.css"] });
    expect(config.maxBodyBytes).toBe(10_000_000);
    expect(config.requiredAssets).toEqual(["style.css"]);
    expect(resolveConfig().maxBodyBytes).toBeUndefined();
    expect(resolveConfig().requiredAssets).toBeUndefined();
  });

  it("rejects invalid declarations", () => {
    expect(() => resolveConfig({ maxBodyBytes: 0 })).toThrow("positive integer");
    expect(() => resolveConfig({ maxBodyBytes: 1.5 })).toThrow("positive integer");
    expect(() => resolveConfig({ requiredAssets: "style.css" as never })).toThrow(
      "must be an array",
    );
    expect(() => resolveConfig({ requiredAssets: ["style.css", "./style.css"] })).toThrow(
      "duplicate",
    );
    expect(() => resolveConfig({ requiredAssets: ["../style.css"] })).toThrow();
  });

  it("emits maxBodyBytes into the generated server only when declared", () => {
    const base = { endpointsFiles: ["posts.ts"], openapi: null, pages: [] };
    expect(backendSource({ ...base, maxBodyBytes: 10_000_000 }).join("\n")).toContain(
      "maxBodyBytes: 10000000,",
    );
    expect(backendSource(base).join("\n")).not.toContain("maxBodyBytes");
  });
});

describe("bodyLimitNotes", () => {
  const ep = discoveryEp;

  it("notes declared file bytes reaching the effective limit", () => {
    expect(bodyLimitNotes([ep(999_999)], undefined)).toEqual([]);
    const notes = bodyLimitNotes([ep(1_000_000)], undefined);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("maxBodyBytes limit of 1000000 bytes");
    expect(notes[0]).toContain("v.file maxSize");
    expect(bodyLimitNotes([ep(8_000_000)], 10_000_000)).toEqual([]);
    expect(bodyLimitNotes([ep(10_000_000)], 10_000_000)).toHaveLength(1);
    expect(bodyLimitNotes([ep(null), ep(undefined), ep(0)], undefined)).toEqual([]);
  });
});

describe("assertRequiredAssets", () => {
  it("passes for present non-empty assets and no declaration", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-assets-"));
    await mkdir(join(root, "public"));
    await writeFile(join(root, "public", "style.css"), "body{}");
    await expect(
      assertRequiredAssets({
        publicDir: "public",
        publicFiles: ["style.css"],
        requiredAssets: ["style.css"],
        root,
      }),
    ).resolves.toBeUndefined();
    await expect(
      assertRequiredAssets({
        publicDir: "public",
        publicFiles: [],
        requiredAssets: undefined,
        root,
      }),
    ).resolves.toBeUndefined();
  });

  it("fails for missing and empty assets", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-assets-"));
    await mkdir(join(root, "public"));
    await writeFile(join(root, "public", "style.css"), "");
    await expect(
      assertRequiredAssets({
        publicDir: "public",
        publicFiles: [],
        requiredAssets: ["style.css"],
        root,
      }),
    ).rejects.toThrow("required asset style.css is missing");
    await expect(
      assertRequiredAssets({
        publicDir: "public",
        publicFiles: ["style.css"],
        requiredAssets: ["style.css"],
        root,
      }),
    ).rejects.toThrow("required asset style.css in public/ is empty");
  });
});

describe("parseHeadersFile and applyStaticHeaders", () => {
  const source = [
    "# comment",
    "  X-Orphan: ignored",
    "/static/*",
    "\tCache-Control: public, max-age=31536000",
    "\t! X-Frame-Options",
    "  !",
    "  malformed-line",
    "/:section/:page",
    "\tX-Section: :section-:missing",
    "/empty",
    "",
  ].join("\r\n");

  it("parses patterns, headers, and detach lines", () => {
    expect(parseHeadersFile(source)).toEqual([
      {
        detach: ["X-Frame-Options"],
        headers: [["Cache-Control", "public, max-age=31536000"]],
        pattern: "/static/*",
      },
      { detach: [], headers: [["X-Section", ":section-:missing"]], pattern: "/:section/:page" },
    ]);
    expect(parseHeadersFile("")).toEqual([]);
  });

  it("applies framework CSP to static HTML regardless of pathname shape", async () => {
    await Promise.all(
      ["/", "/index.html", "/products"].map(async (pathname) => {
        const res = apply(
          new Response("<html/>", { headers: { "content-type": "text/html; charset=utf-8" } }),
          pathname,
          "default-src 'self'",
        );
        expect(res.headers.get("content-security-policy")).toBe("default-src 'self'");
        expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
        expect(res.headers.get("referrer-policy")).toBe("same-origin");
        await expect(res.text()).resolves.toBe("<html/>");
      }),
    );
  });

  it("sandboxes SVG, leaves other types without CSP, and honors csp off", () => {
    const svg = apply(
      new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }),
      "/logo.svg",
      "default-src 'self'",
    );
    expect(svg.headers.get("content-security-policy")).toBe("sandbox");
    const css = apply(
      new Response("body{}", { headers: { "content-type": "text/css" } }),
      "/style.css",
      "default-src 'self'",
    );
    expect(css.headers.get("content-security-policy")).toBeNull();
    expect(css.headers.get("x-frame-options")).toBeNull();
    const off = apply(
      new Response("<html/>", { headers: { "content-type": "text/html" } }),
      "/",
      undefined,
    );
    expect(off.headers.get("content-security-policy")).toBeNull();
    const bare = new Response("x");
    bare.headers.delete("content-type");
    const noType = apply(bare, "/x", "default-src 'self'");
    const assetHtml = applyStaticHeaders({
      assetPath: "index.html",
      csp: "default-src 'self'",
      pathname: "/",
      response: new Response("<html/>", {
        headers: { "content-type": "application/octet-stream" },
      }),
      rules: [],
    });
    expect(assetHtml.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(assetHtml.headers.get("content-security-policy")).toBe("default-src 'self'");
    const assetSvg = applyStaticHeaders({
      assetPath: "logo.svg",
      csp: "default-src 'self'",
      pathname: "/logo",
      response: new Response("<svg/>"),
      rules: [],
    });
    expect(assetSvg.headers.get("content-security-policy")).toBe("sandbox");
    const assetCss = applyStaticHeaders({
      assetPath: "style.css",
      csp: "default-src 'self'",
      pathname: "/style.css",
      response: new Response("body{}", { headers: { "content-type": "text/css" } }),
      rules: [],
    });
    expect(assetCss.headers.get("content-security-policy")).toBeNull();
    expect(noType.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("applies user rules with placeholders and detach, withdrawing managed framework headers", () => {
    const rules = parseHeadersFile(
      [
        "/static/*",
        "\tCache-Control: public",
        "\t! X-Frame-Options",
        "/:section/:page",
        "\tX-Section: :section-:missing",
        "/",
        "\tReferrer-Policy: no-referrer",
      ].join("\n"),
    );
    const asset = applyRules(
      new Response("body{}", {
        headers: { "content-type": "text/css", "x-frame-options": "DENY" },
      }),
      "/static/style.css",
      rules,
    );
    expect(asset.headers.get("cache-control")).toBe("public");
    expect(asset.headers.get("x-frame-options")).toBeNull();
    const page = applyRules(
      new Response("<html/>", { headers: { "content-type": "text/html" } }),
      "/docs/intro",
      rules,
    );
    expect(page.headers.get("x-section")).toBe("docs-:missing");
    const home = applyRules(
      new Response("<html/>", { headers: { "content-type": "text/html" } }),
      "/",
      rules,
    );
    expect(home.headers.get("referrer-policy")).toBe("no-referrer");
    const preset = apply(
      new Response("<html/>", {
        headers: { "content-security-policy": "default-src 'none'", "content-type": "text/html" },
      }),
      "/",
      "default-src 'self'",
    );
    expect(preset.headers.get("content-security-policy")).toBe("default-src 'none'");
  });
});

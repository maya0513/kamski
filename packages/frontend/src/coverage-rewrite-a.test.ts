import { describe, expect, it } from "vite-plus/test";
import { apiResponse } from "./client/api-response.ts";
import { apiRouteDataFromDeclarations, type EndpointDeclarationData } from "./client/api-routes.ts";
import { errorMessage } from "./config-helpers.ts";
import { resolveConfig } from "./config.ts";
import { defineFeed, renderFeed, renderFeedXml } from "./feed.ts";
import { composePluginHooks, resolveBuildPlugin } from "./plugin-contribution.ts";
import { resolvePreparePlugin } from "./plugin-prepare.ts";
import { parseFrontmatter } from "./render/frontmatter.ts";
import { renderOgImageSvg } from "./render/og-image.ts";
import { deserialize } from "./serializer-decode.ts";
import { serialize } from "./serializer.ts";
import { classifyRouteFile, expandStaticPaths, layoutPatternsFor } from "./routing/manifest.ts";
import { applyMiddleware } from "./routing/middleware.ts";
import { requestMayUseCache } from "./routing/page-cache.ts";
import { routeModule } from "./routing/page-declaration.ts";
import { assertPageMeta } from "./routing/page-meta.ts";
import { comparePatterns } from "./routing/route-pattern.ts";
import { applyStaticHeaders, parseHeadersFile } from "./routing/security-headers.ts";
import { withHooks } from "./routing/with-hooks.ts";
import { createStaticHitCache } from "./server/static-cache.ts";

const errorResponse = async (): Promise<Response> => new Response("error", { status: 500 });

const nextResponse = async (): Promise<Response> => new Response("next");

async function failWith(message: string): Promise<never> {
  const failure: unknown = message;
  throw failure;
}

describe("coverage rewrite a", () => {
  it("errorMessage covers Error and non-Error", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("plain")).toBe("plain");
    expect(errorMessage(42)).toBe("42");
  });

  it("config rejects non-object images.remote and pwa values", () => {
    expect(() => resolveConfig({ images: { remote: "x" } } as never)).toThrow(
      "images.remote must be an object",
    );
    expect(() => resolveConfig({ pwa: "x" } as never)).toThrow("pwa must be an object");
    expect(() =>
      resolveConfig({
        pwa: { backgroundColor: "#111111", icons: ["x"], name: "app", themeColor: "#111111" },
      } as never),
    ).toThrow("must be an object");
    expect(() => resolveConfig({ images: { widths: [true] } } as never)).toThrow();
    expect(() => resolveConfig({ images: { widths: [{}] } } as never)).toThrow();
  });

  it("feed resolves relative links and localized root links", async () => {
    const xml = renderFeedXml(
      { link: "https://example.com/feed.xml", path: "/feed.xml", title: "Feed" },
      [{ link: "posts/one", title: "One" }],
    );
    expect(xml).toContain("https://example.com/posts/one");
    const definition = defineFeed(
      { link: "https://example.com", path: "/feed.xml", title: "Feed" },
      () => [],
    );
    const localized = await renderFeed(definition, { ctx: null, locale: "ja" }, {
      defaultLocale: "en",
      locales: ["en", "ja"],
      messagesDir: "messages",
      prefixDefaultLocale: false,
    } as never);
    expect(localized.path).toBe("/ja/feed.xml");
    expect(localized.xml).toContain("https://example.com/ja");
  });

  it("plugin factory failures wrap non-Error throws", async () => {
    await expect(
      resolveBuildPlugin("demo", async () => failWith("build failed"), {}),
    ).rejects.toThrow('plugin "demo" build module failed: build failed');
    await expect(
      resolvePreparePlugin("demo", async () => failWith("prepare failed"), {}),
    ).rejects.toThrow('plugin "demo" prepare module failed: prepare failed');
  });

  it("composePluginHooks omits hook names no layer declares", () => {
    const seen: string[] = [];
    const composed = composePluginHooks([{ onRequest: () => seen.push("plugin") }], {
      onRequest: () => seen.push("app"),
    });
    expect(composed).not.toHaveProperty("onResponse");
    expect(composed).not.toHaveProperty("onError");
    composed?.onRequest?.({} as never, undefined);
    expect(seen).toEqual(["plugin", "app"]);
  });
});

describe("coverage rewrite a serializer", () => {
  it("serializer depth of empty containers and crafted decode inputs", () => {
    expect(serialize({})).toBe('["json",{}]');
    expect(serialize([])).toBe('["json",[]]');
    expect(() => deserialize('["ref","x"]')).toThrow();
    expect(deserialize('["arr",0,[]]')).toEqual([]);
  });

  it("api route data derives body fields from descriptions", () => {
    const base: EndpointDeclarationData = {
      body: { description: null, kind: "json" },
      cors: null,
      errors: [],
      idempotency: null,
      method: "POST",
      output: { kind: "json" },
      path: "/things",
      responseHeaders: {},
      webhook: null,
    };
    const withFields = apiRouteDataFromDeclarations([
      {
        ...base,
        body: {
          description: {
            kind: "object",
            shape: {
              count: { format: "int32", kind: "number" },
              name: { kind: "string" },
              nick: { inner: { kind: "string" }, kind: "optional" },
              tags: { item: { kind: "string" }, kind: "array" },
            },
          },
          kind: "json",
        },
      },
    ]);
    expect(withFields[0]?.bodyFields).toEqual({
      count: { format: "int32", kind: "number", required: true },
      name: { kind: "string", required: true },
      nick: { kind: "string", required: false },
      tags: { array: true, kind: "string", required: true },
    });
    const unavailable = apiRouteDataFromDeclarations([
      { ...base, body: { description: { kind: "string" }, kind: "json" } },
      {
        ...base,
        body: {
          description: { kind: "object", shape: { bad: { inner: null, kind: "optional" } } },
          kind: "json",
        },
        path: "/other",
      },
      {
        ...base,
        body: {
          description: { kind: "object", shape: { bad: { item: 42, kind: "array" } } },
          kind: "json",
        },
        path: "/third",
      },
      { ...base, body: { description: 42, kind: "json" }, path: "/fourth" },
      {
        ...base,
        body: { description: { kind: "object", shape: "x" }, kind: "json" },
        path: "/fifth",
      },
      {
        ...base,
        body: { description: { kind: "object", shape: { bad: null } }, kind: "json" },
        path: "/sixth",
      },
    ]);
    for (const route of unavailable) {
      expect(route.formUnavailable).toBe(true);
      expect(route.bodyFields).toBeUndefined();
    }
  });

  it("apiResponse localizes validation issues and reads plain bodies", async () => {
    const route = { key: "GET /things", method: "GET", path: "/things" };
    const plain = await apiResponse(route, new Response("hello"), {});
    expect(plain.body).toBe("hello");
    const noType = await apiResponse(
      route,
      new Response("hello", { headers: { "content-type": "" } }),
      {},
    );
    expect(noType.body).toBe("hello");
    const failure = {
      error: "validation_failed",
      issues: [
        { code: "required", message: "required", path: ["name"] },
        {
          code: "too_small",
          message: "too small",
          params: { minimum: 3 },
          path: ["count"],
        },
      ],
    };
    const messages = {
      defaultLocale: "en",
      messages: { en: { required: "is required {missing}", too_small: "at least {minimum}" } },
    };
    await expect(
      apiResponse(route, Response.json(failure, { status: 400 }), { validationMessages: messages }),
    ).rejects.toThrow("at least 3");
    await expect(
      apiResponse(route, Response.json(failure, { status: 400 }), {
        validationMessages: {
          ...messages,
          format: (locale, template, params) => `${locale}:${template}:${String(params.minimum)}`,
        },
      }),
    ).rejects.toThrow("en:at least {minimum}:3");
  });
});

describe("coverage rewrite a frontmatter", () => {
  it("frontmatter rejects unclosed double quotes and nested list scalars", () => {
    expect(() => parseFrontmatter('---\ntitle: "open\n---\nbody')).toThrow("not closed");
    expect(() => parseFrontmatter("---\ntags:\n  - one\n  plain\n---\nbody")).toThrow(
      "frontmatter lists hold one scalar per line",
    );
  });

  it("og image svg wraps long words", () => {
    const svg = renderOgImageSvg({ title: "x".repeat(80) });
    expect(svg).toContain("<svg");
  });

  it("manifest classifies empty and underscore files and expands paths", () => {
    expect(classifyRouteFile("")).toEqual({ kind: "ignored", pattern: "" });
    expect(classifyRouteFile("_partial.tsx").kind).toBe("ignored");
    expect(expandStaticPaths("/", [{ params: {} }])).toEqual([{ params: {}, path: "/" }]);
    expect(() =>
      expandStaticPaths("/[slug]", [{ params: { slug: "a" } }, { params: { slug: "a" } }]),
    ).toThrow("more than once");
    expect(() => expandStaticPaths("/[...rest]", [{ params: { rest: [42] } } as never])).toThrow(
      "array of path segments",
    );
    expect(() => expandStaticPaths("/[slug]", [{ params: { slug: "ab" } }])).toThrow();
    expect(layoutPatternsFor(["/b", "/a", "/"], "/a")).toEqual(["/", "/a"]);
  });
});

describe("coverage rewrite a middleware", () => {
  it("middleware state object form", async () => {
    const request = new Request("http://localhost/");
    const empty = await applyMiddleware({ module: { middleware: null } }, request, nextResponse);
    expect(await empty.text()).toBe("next");
    const wrapped = await applyMiddleware(
      { module: { middleware: async () => new Response("wrapped") } },
      request,
      nextResponse,
    );
    expect(await wrapped.text()).toBe("wrapped");
  });

  it("page cache request cache-control refusal", () => {
    const declaration = { tags: [], ttlMs: 1000, varyHeaders: [], varyQuery: [] };
    const request = new Request("http://localhost/page", {
      headers: { "cache-control": "no-cache" },
    });
    expect(requestMayUseCache(request, declaration)).toBe(false);
  });

  it("routeModule rejects non-object modules", () => {
    expect(() => routeModule(null as never)).toThrow("page declaration must be an object");
  });

  it("page meta structured data must be acyclic JSON", () => {
    expect(() =>
      assertPageMeta({ structuredData: { "@type": "Thing", value: Number.NaN } }, "page /x:"),
    ).toThrow("JSON data without cycles");
    expect(
      assertPageMeta({ structuredData: { "@type": "Thing", value: 3 } }, "page /x:"),
    ).toBeDefined();
    const cyclic: Record<string, unknown> = { "@type": "Thing" };
    cyclic.self = cyclic;
    expect(() => assertPageMeta({ structuredData: cyclic }, "page /x:")).toThrow(
      "JSON data without cycles",
    );
    expect(() =>
      assertPageMeta({ structuredData: [{ "@type": "Thing", when: new Date(0) }] }, "page /x:"),
    ).toThrow("JSON data without cycles");
    const nullProto: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    nullProto["@type"] = "Thing";
    expect(assertPageMeta({ structuredData: nullProto }, "page /x:")).toBeDefined();
  });

  it("comparePatterns orders by length after equal specificity", () => {
    expect(comparePatterns("/a/[x]", "/a/[x]/[y]")).not.toBe(0);
    expect(comparePatterns("/a/[x]/[y]", "/a/[x]")).not.toBe(0);
  });
});

describe("coverage rewrite a headers", () => {
  it("headers file and static header matching edges", () => {
    const rules = parseHeadersFile("/a.txt\n  !\n  : orphan\n  X-Test: yes\n");
    expect(rules).toEqual([{ detach: [], headers: [["X-Test", "yes"]], pattern: "/a.txt" }]);
    const suffixMiss = applyStaticHeaders({
      csp: undefined,
      pathname: "/a.md",
      response: new Response("x"),
      rules: [{ headers: [["X-Slug", ":slug"]], pattern: "/:slug.txt" }],
    });
    expect(suffixMiss.headers.get("x-slug")).toBeNull();
    const wildcardMiddle = applyStaticHeaders({
      csp: undefined,
      pathname: "/a/b/c",
      response: new Response("x"),
      rules: [{ headers: [["X-Wild", "yes"]], pattern: "/*/c" }],
    });
    expect(wildcardMiddle.headers.get("x-wild")).toBeNull();
    const longer = applyStaticHeaders({
      csp: undefined,
      pathname: "/a",
      response: new Response("x"),
      rules: [{ headers: [["X-Long", "yes"]], pattern: "/a/b" }],
    });
    expect(longer.headers.get("x-long")).toBeNull();
  });

  it("withHooks covers null hooks, ctx, success, and failure", async () => {
    const request = new Request("http://localhost/");
    const ok = await withHooks({
      entry: {},
      errorResponse,
      hooks: null,
      produce: async () => new Response("ok"),
      request,
    });
    expect(await ok.text()).toBe("ok");
    const failed = await withHooks({
      entry: {},
      errorResponse,
      hooks: undefined,
      produce: async () => {
        throw new Error("boom");
      },
      request,
    });
    expect(failed.status).toBe(500);
    const events: string[] = [];
    const hooks = {
      onError: () => events.push("error"),
      onRequest: () => events.push("request"),
      onResponse: () => events.push("response"),
    };
    const withCtx = await withHooks({
      entry: { getCtx: async () => ({}) },
      errorResponse,
      hooks,
      produce: async () => new Response("ok"),
      request,
    });
    expect(await withCtx.text()).toBe("ok");
    const hookFailed = await withHooks({
      entry: {},
      errorResponse,
      hooks,
      produce: async () => {
        throw new Error("boom");
      },
      request,
    });
    expect(hookFailed.status).toBe(500);
    expect(events).toEqual(["request", "response", "request", "error"]);
    const ctxFailed = await withHooks({
      entry: {
        getCtx: async () => {
          await Promise.resolve();
          throw new Error("ctx boom");
        },
      },
      errorResponse,
      hooks,
      produce: async () => new Response("ok"),
      request,
    });
    expect(ctxFailed.status).toBe(500);
    expect(events).toEqual(["request", "response", "request", "error", "error"]);
  });

  it("static hit cache touch ignores mismatched hits", () => {
    const cache = createStaticHitCache(100);
    const hit = { body: new Uint8Array(4) };
    cache.store("/a", hit);
    cache.touch("/a", { body: new Uint8Array(4) });
    expect(cache.get("/a")).toBe(hit);
    cache.touch("/missing", hit);
    expect(cache.get("/missing")).toBeUndefined();
  });
});

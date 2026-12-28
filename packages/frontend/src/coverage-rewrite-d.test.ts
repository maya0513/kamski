import { describe, expect, it } from "vite-plus/test";
import { apiResponse } from "./client/api-response.ts";
import { resolveConfig } from "./config.ts";
import { parseFrontmatter } from "./render/frontmatter.ts";
import { renderOgImageSvg } from "./render/og-image.ts";
import { streamDocumentResponse } from "./render/stream-document.ts";
import { addPageRoute } from "./routing/manifest-pages.ts";
import { buildRouteManifest } from "./routing/manifest.ts";
import { ogImageResponse } from "./routing/og-route.ts";
import { notFoundResponse, type PageResponseState } from "./routing/page-response.ts";
import { assertPageMeta } from "./routing/page-meta.ts";
import { applyStaticHeaders } from "./routing/security-headers.ts";
import { createRouter } from "./routing/router.ts";
import { createWorker } from "./server/cloudflare.ts";
import { deserialize } from "./serializer-decode.ts";
import { serialize } from "./serializer.ts";
import { fakeEntry, rendered } from "./runtime.test-helpers.ts";

describe("coverage rewrite d", () => {
  it("serializer empty containers and invalid container ids", () => {
    expect(serialize(new Map())).toBe('["map2",0,[]]');
    expect(serialize(new Set())).toBe('["set",0,[]]');
    expect(() => deserialize('["obj2","x",[]]')).toThrow();
    expect(() => deserialize('["arr",-1,[]]')).toThrow();
  });

  it("apiResponse invalid json and missing content type", async () => {
    const route = { key: "GET /things", method: "GET", path: "/things" };
    const invalid = await apiResponse(
      route,
      new Response("not json", { headers: { "content-type": "application/json" } }),
      {},
    );
    expect(invalid.body).toBe("not json");
    const response = new Response("hello");
    response.headers.delete("content-type");
    const missing = await apiResponse(route, response, {});
    expect(missing.body).toBe("hello");
  });

  it("frontmatter mixed block entries", () => {
    expect(() => parseFrontmatter("---\nmeta:\n  title: Hi\n  - item\n---\nbody")).toThrow(
      "frontmatter lists hold one scalar per line",
    );
  });

  it("og image empty title", () => {
    expect(renderOgImageSvg({ title: "" })).toContain('fill="#111111"');
  });

  it("manifest layout depth and localized merges", () => {
    const manifest = buildRouteManifest(["a/b/_layout.tsx", "_layout.tsx", "a/_layout.tsx"]);
    expect(manifest.layouts.map((layout) => layout.pattern)).toEqual(["/", "/a", "/a/b"]);
    const localized = buildRouteManifest(["about.en.md", "about.ja.md", "about.fr.md"], {
      defaultLocale: "en",
      locales: ["en", "ja", "fr"],
    });
    expect(localized.routes[0]?.markdownFiles).toEqual({
      en: "about.en.md",
      fr: "about.fr.md",
      ja: "about.ja.md",
    });
    const routes: { file: string; kind: "page"; pattern: string }[] = [];
    addPageRoute({
      classifiedPattern: "/ja",
      file: "home.ja.md",
      i18n: { defaultLocale: "en", locales: ["en", "ja"] },
      routes,
      seenPatterns: new Map(),
    });
    expect(routes[0]?.pattern).toBe("/");
  });

  it("og image without locale prefix", async () => {
    const pages = createRouter([{ pattern: "/about", value: "/about" }]);
    const response = await ogImageResponse({
      config: resolveConfig({ i18n: { locales: ["en", "ja"] }, lang: "en" }),
      pages,
      pathname: "/og/about.png",
      renderPage: async () => ({
        meta: { ogImage: true as const },
        page: { bodyHtml: "<main>about</main>", islands: [] },
        title: "About",
      }),
      renderer: async () => new Uint8Array([137]),
      request: new Request("http://localhost/og/about.png"),
    });
    expect(response?.status).toBe(200);
  });
});

describe("coverage rewrite d more", () => {
  it("page meta cyclic arrays and function values", () => {
    const list: unknown[] = [];
    list.push(list);
    expect(() =>
      assertPageMeta({ structuredData: { "@type": "Thing", list } }, "page /x:"),
    ).toThrow("JSON data without cycles");
    expect(() =>
      assertPageMeta({ structuredData: { "@type": "Thing", run: () => 1 } }, "page /x:"),
    ).toThrow("JSON data without cycles");
  });

  it("notFound state without loader and localized default prefix", async () => {
    const state: PageResponseState = {
      config: resolveConfig({ i18n: { locales: ["en", "ja"] }, lang: "en" }),
      hasError: false,
      hasNotfound: true,
      module: { renderRoute: async () => rendered("missing", "nf") },
    };
    const plain = await notFoundResponse(state);
    expect(plain.status).toBe(404);
    const prefixed = await notFoundResponse(state, "/assets/client.js", "/en/missing");
    expect(prefixed.status).toBe(404);
  });

  it("static header matching rule without detach", () => {
    const matched = applyStaticHeaders({
      csp: undefined,
      pathname: "/a/b",
      response: new Response("x"),
      rules: [{ headers: [["X-Test", "yes"]], pattern: "/a" }],
    });
    expect(matched.headers.get("x-test")).toBeNull();
    const exact = applyStaticHeaders({
      csp: undefined,
      pathname: "/a",
      response: new Response("x"),
      rules: [{ headers: [["X-Test", "yes"]], pattern: "/a" }],
    });
    expect(exact.headers.get("x-test")).toBe("yes");
  });

  it("worker asset without content type", async () => {
    const assets = {
      fetch: async (): Promise<Response> => {
        const response = new Response("asset");
        response.headers.delete("content-type");
        return response;
      },
    };
    const worker = createWorker({
      config: resolveConfig(),
      entry: fakeEntry(),
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    const response = await worker.fetch(new Request("http://localhost/note.txt"), {
      ASSETS: assets,
    });
    expect(await response.text()).toBe("asset");
    expect(response.headers.get("content-type")).toContain("text/plain");
  });

  it("stream document cancellation with a custom iterator", async () => {
    let releaseNext!: (step: IteratorResult<string, undefined>) => void;
    let calls = 0;
    const body = {
      [Symbol.asyncIterator]() {
        return {
          async next(): Promise<IteratorResult<string, undefined>> {
            calls += 1;
            if (calls === 1) {
              return { done: false, value: "<main>first</main>" };
            }
            return new Promise((resolve) => {
              releaseNext = resolve;
            });
          },
          async return(): Promise<IteratorResult<string, undefined>> {
            return { done: true, value: undefined };
          },
        };
      },
    };
    const response = await streamDocumentResponse(
      { body, meta: undefined, title: "Hi" },
      { lang: "en", loaderSrc: "/assets/client.js", navigation: "document" },
    );
    const reader = response.body?.getReader();
    await reader?.read();
    const cancelling = reader?.cancel();
    releaseNext({ done: false, value: "<p>second</p>" });
    await cancelling;
    await new Promise((resolve) => {
      setTimeout(() => {
        resolve(undefined);
      }, 10);
    });
    expect(response.status).toBe(200);
  });

  it("stream document cancellation after pump completion", async () => {
    let releaseNext!: (step: IteratorResult<string, undefined>) => void;
    let calls = 0;
    const body = {
      [Symbol.asyncIterator]() {
        return {
          async next(): Promise<IteratorResult<string, undefined>> {
            calls += 1;
            if (calls === 1) {
              return { done: false, value: "<main>first</main>" };
            }
            return new Promise((resolve) => {
              releaseNext = resolve;
            });
          },
          async return(): Promise<IteratorResult<string, undefined>> {
            return { done: true, value: undefined };
          },
        };
      },
    };
    const response = await streamDocumentResponse(
      { body, meta: undefined, title: "Hi" },
      { lang: "en", loaderSrc: "/assets/client.js", navigation: "document" },
    );
    const reader = response.body?.getReader();
    await reader?.read();
    const cancelling = reader?.cancel();
    releaseNext({ done: true, value: undefined });
    await cancelling;
    await new Promise((resolve) => {
      setTimeout(() => {
        resolve(undefined);
      }, 10);
    });
    expect(response.status).toBe(200);
  });
});

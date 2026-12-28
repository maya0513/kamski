import { h } from "preact";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "./config.ts";
import { AsyncBoundary, collectStreamResult } from "./render/stream.ts";
import { streamDocumentResponse } from "./render/stream-document.ts";
import { renderPage } from "./render/render.ts";
import { normalizePageCache } from "./routing/load.ts";
import { buildRouteManifest } from "./routing/manifest.ts";
import { ogImageResponse } from "./routing/og-route.ts";
import {
  errorResponse,
  notFoundResponse,
  outcomeToResponse,
  textResponse,
  type PageResponseState,
} from "./routing/page-response.ts";
import { assertRouteModuleDeclarations } from "./routing/page-validation.ts";
import { createRouter } from "./routing/router.ts";
import { createRuntimeApp, createRuntimeHandler } from "./routing/runtime.ts";
import { fakeEntry, noStatic, rendered } from "./runtime.test-helpers.ts";

const ogRender = async () => ({
  meta: { ogImage: true as const },
  page: { bodyHtml: "<main>home</main>", islands: [] },
  title: "Home",
});
const ogRenderer = async (): Promise<Uint8Array> => new Uint8Array([137, 80, 78, 71]);

async function* chunkBody(): AsyncGenerator<string, undefined, unknown> {
  yield "<main>hi</main>";
  return undefined;
}

async function* emptyBody(): AsyncGenerator<string, undefined, unknown> {
  yield* [];
  return undefined;
}

const i18nConfig = resolveConfig({ i18n: { locales: ["en", "ja"] }, lang: "en" });
const prefixedConfig = resolveConfig({
  i18n: { locales: ["en", "ja"], prefixDefaultLocale: true },
  lang: "en",
});

function handlerFor(config = i18nConfig): (request: Request) => Promise<Response> {
  const app = createRuntimeApp({
    config,
    entry: fakeEntry(),
    hasError: false,
    hasNotfound: false,
    pages: ["/", "/about"],
  });
  return createRuntimeHandler(app, noStatic);
}

describe("coverage rewrite c runtime", () => {
  it("i18n locale splitting", async () => {
    const handler = handlerFor();
    const ja = await handler(new Request("http://localhost/ja/about"));
    expect(ja.status).toBe(200);
    const jaRoot = await handler(new Request("http://localhost/ja"));
    expect(jaRoot.status).toBe(200);
    const prefixedDefault = await handler(new Request("http://localhost/en/about"));
    expect(prefixedDefault.status).toBe(404);
    const plain = await handler(new Request("http://localhost/about"));
    expect(plain.status).toBe(200);
    const prefixed = handlerFor(prefixedConfig);
    const missingPrefix = await prefixed(new Request("http://localhost/about"));
    expect(missingPrefix.status).toBe(404);
    const withPrefix = await prefixed(new Request("http://localhost/en/about"));
    expect(withPrefix.status).toBe(200);
  });

  it("og image i18n paths", async () => {
    const pages = createRouter([{ pattern: "/", value: "/" }]);
    const ja = await ogImageResponse({
      config: i18nConfig,
      pages,
      pathname: "/og/ja.png",
      renderPage: ogRender,
      renderer: ogRenderer,
      request: new Request("http://localhost/og/ja.png"),
    });
    expect(ja?.status).toBe(200);
    const unprefixed = await ogImageResponse({
      config: prefixedConfig,
      pages,
      pathname: "/og.png",
      renderPage: ogRender,
      renderer: ogRenderer,
      request: new Request("http://localhost/og.png"),
    });
    expect(unprefixed).toBeNull();
  });

  it("localized markdown manifest merging", () => {
    const manifest = buildRouteManifest(["about.ja.md", "about.en.md", "index.ja.md"], {
      defaultLocale: "en",
      locales: ["en", "ja"],
    });
    const about = manifest.routes.find((route) => route.pattern === "/about");
    expect(about?.markdownFiles).toEqual({ en: "about.en.md", ja: "about.ja.md" });
    expect(about?.file).toBe("about.en.md");
    const root = manifest.routes.find((route) => route.pattern === "/");
    expect(root?.markdownFiles).toEqual({ ja: "index.ja.md" });
  });
});

describe("coverage rewrite c page response", () => {
  const state: PageResponseState = {
    config: resolveConfig({}),
    hasError: false,
    hasNotfound: false,
    module: {
      renderRoute: async () => rendered("title", "body"),
    },
  };

  it("textResponse argument orders", async () => {
    const byStatus = textResponse(404, "missing");
    expect(byStatus.status).toBe(404);
    expect(await byStatus.text()).toBe("missing");
    const byBody = textResponse("missing", 404);
    expect(byBody.status).toBe(404);
  });

  it("state-shaped responses", async () => {
    const notFound = await notFoundResponse(state, "/assets/client.js", "/missing");
    expect(notFound.status).toBe(404);
    const outcome = await outcomeToResponse({
      loaderSrc: "/assets/client.js",
      outcome: rendered("title", "body"),
      pathname: "/about",
      state,
    });
    expect(outcome?.status).toBe(200);
    const textError = await errorResponse({
      accept: "application/json",
      error: new Error("broken"),
      loaderSrc: "/assets/client.js",
      pathname: "/about",
      state,
    });
    expect(textError.status).toBe(500);
    expect(await textError.text()).toBe("broken");
    const htmlError = await errorResponse({
      accept: null,
      error: new Error("broken"),
      loaderSrc: "/assets/client.js",
      pathname: "/about",
      state,
    });
    expect(htmlError.status).toBe(500);
  });

  it("cache declaration validation", () => {
    expect(() => normalizePageCache("/x", { ttlSeconds: 60, varyHeaders: [42] } as never)).toThrow(
      "header names in varyHeaders",
    );
    expect(() => normalizePageCache("/x", "cache" as never)).toThrow("must be an object");
    expect(() => {
      assertRouteModuleDeclarations("/x", {
        cache: { ttlSeconds: "60" },
        default: () => null,
        render: "server",
      } as never);
    }).toThrow("ttlSeconds");
  });
});

describe("coverage rewrite c stream", () => {
  it("async boundary without fallback outside a stream", () => {
    const page = renderPage(h(AsyncBoundary, null, async () => h("p", null, "late")));
    expect(page.bodyHtml).toBe("");
  });

  it("collectStreamResult with a plain generator", async () => {
    const result = await collectStreamResult({
      body: chunkBody(),
      meta: undefined,
      title: "Hi",
    });
    expect(result.page.bodyHtml).toBe("<main>hi</main>");
    expect(result.page.islands).toEqual([]);
  });

  it("stream document with immediate completion", async () => {
    const response = await streamDocumentResponse(
      { body: emptyBody(), meta: undefined, title: "Hi" },
      { lang: "en", loaderSrc: "/assets/client.js", navigation: "document" },
    );
    expect(await response.text()).toContain("<title>Hi</title>");
  });

  it("stream document with a non-array completion after chunks", async () => {
    const response = await streamDocumentResponse(
      { body: chunkBody(), meta: undefined, title: "Hi" },
      { lang: "en", loaderSrc: "/assets/client.js", navigation: "document" },
    );
    expect(await response.text()).toContain("<main>hi</main>");
  });

  it("stream document cancellation during pump", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function* body(): AsyncGenerator<string, undefined, unknown> {
      yield "<main>first</main>";
      await gate;
      yield "<p>second</p>";
      return undefined;
    }
    const response = await streamDocumentResponse(
      { body: body(), meta: undefined, title: "Hi" },
      { lang: "en", loaderSrc: "/assets/client.js", navigation: "document" },
    );
    const reader = response.body?.getReader();
    await reader?.read();
    const cancelling = reader?.cancel();
    release();
    await cancelling;
    await new Promise((resolve) => {
      setTimeout(() => {
        resolve(undefined);
      }, 10);
    });
    expect(response.status).toBe(200);
  });
});

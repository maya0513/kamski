// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { installClientNavigation } from "./client/navigation.ts";
import { intentPrefetch } from "./client/navigation-prefetch.ts";
import { fireAndForget } from "./fire-and-forget.ts";
import type { ClientRoute } from "./routing/navigation.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { clickLink } from "./client.test-helpers.tsx";

const routes: ClientRoute[] = [
  { layout: "/", navigation: "swap", pattern: "/", render: "static" },
  {
    layout: "/",
    navigation: "swap",
    pattern: "/guide",
    prefetch: { freshFor: "30s", on: "intent" },
    render: "static",
  },
];

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("swap prefetch edges", () => {
  it("retries at navigation when the prefetch fetch fails", async () => {
    document.head.innerHTML = "<title>Home</title>";
    document.body.innerHTML = '<main>home</main><a href="/guide">guide</a>';
    globalThis.history.pushState(null, "", "/");
    let fetches = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (): Promise<Response> => {
        fetches += 1;
        await Promise.resolve();
        if (fetches === 1) {
          throw new Error("network down");
        }
        return new Response(
          "<!doctype html><html><head><title>G</title></head><body><main>guide body</main></body></html>",
          {
            headers: { "content-type": "text/html" },
          },
        );
      }),
    );
    const uninstall = installClientNavigation({ fallback: vi.fn(), lang: "en", routes });
    document
      .querySelector('a[href="/guide"]')
      ?.dispatchEvent(new Event("pointerover", { bubbles: true }));
    await flush(6);
    clickLink("/guide");
    await flush(8);
    expect(fetches).toBe(2);
    expect(document.body.textContent).toContain("guide body");
    uninstall();
  });
  it("ignores intent for a page without a declaration", () => {
    fireAndForget(Promise.reject(new Error("ignored")));
    intentPrefetch({
      canFetchSwap: true,
      decision: "document",
      path: "/guide",
      renderer: undefined,
      store: { prefetchedSwap: new Map(), prefetchingSwap: new Set() },
      target: {
        locale: "en",
        params: {},
        pathname: "/guide",
        route: {
          layout: "/",
          navigation: "swap",
          pattern: "/guide",
          prefetch: { freshFor: "30s", on: "intent" },
          render: "static",
        },
      },
    });
    intentPrefetch({
      canFetchSwap: true,
      decision: "swap",
      path: "/guide",
      renderer: undefined,
      store: { prefetchedSwap: new Map(), prefetchingSwap: new Set() },
      target: {
        locale: "en",
        params: {},
        pathname: "/guide",
        route: {
          layout: "/",
          navigation: "swap",
          pattern: "/guide",
          prefetch: { freshFor: "soon", on: "intent" },
          render: "static",
        },
      },
    });
    intentPrefetch({
      canFetchSwap: true,
      decision: "swap",
      path: "/about",
      renderer: undefined,
      store: { prefetchedSwap: new Map(), prefetchingSwap: new Set() },
      target: {
        locale: "en",
        params: {},
        pathname: "/about",
        route: { layout: "/", navigation: "swap", pattern: "/about", render: "static" },
      },
    });
  });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { installClientNavigation } from "./client/navigation.ts";
import { redirect } from "./routing/load.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { clickLink, spaRoutes } from "./client.test-helpers.tsx";

const routes = spaRoutes;

const html = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body>${body}</body></html>`;

function pageModule(label: string): unknown {
  return { default: () => <main>{label}</main>, page: { title: label } };
}

function setup(options: {
  body: string;
  importModule?(src: string): Promise<unknown>;
  routes?: typeof spaRoutes;
  url: string;
}) {
  document.head.innerHTML = "<title>Shell</title>";
  document.body.innerHTML = options.body;
  globalThis.history.pushState(null, "", options.url);
  const fallback = vi.fn();
  const fetchHtml = vi.fn(async (url: string): Promise<string> => {
    await Promise.resolve();
    return html(url, `<main>fetched ${url}</main><a href="/">home</a>`);
  });
  const imported: string[] = [];
  const uninstall = installClientNavigation({
    title: "App",
    fallback,
    fetchHtml,
    importModule: async (src: string) => {
      imported.push(src);
      if (options.importModule !== undefined) {
        return options.importModule(src);
      }
      return pageModule(src);
    },
    lang: "en",
    routes: options.routes ?? routes,
  });
  return { fallback, fetchHtml, imported, uninstall };
}

beforeEach(() => {
  vi.spyOn(globalThis, "scrollTo").mockImplementation(() => undefined);
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("spa boot and transitions", () => {
  it("boots the browser-rendered page named by the shell URL", async () => {
    const { uninstall } = setup({
      body: '<nav>shell</nav><div data-kamski-client-root=""></div>',
      url: "/app/items",
    });
    await flush(6);
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).toContain(
      "/assets/pages/items.js",
    );
    expect(document.title).toBe("/assets/pages/items.js");
    uninstall();
  });

  it("keeps the shell title when no default title is declared", async () => {
    document.head.innerHTML = "<title>Shell title</title>";
    document.body.innerHTML = '<div data-kamski-client-root=""></div>';
    globalThis.history.pushState(null, "", "/app/items");
    const uninstall = installClientNavigation({
      fallback: vi.fn(),
      importModule: async () => ({ default: () => <main>items</main> }),
      lang: "en",
      routes,
    });
    await flush(6);
    expect(document.title).toBe("Shell title");
    uninstall();
  });

  it("moves inside the spa scope without fetching html and pushes history", async () => {
    const { fetchHtml, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div><a href="/app/items/7">item</a><a href="/guide">guide</a><a href="/app/print">print</a><a href="/admin">admin</a>',
      url: "/app/items",
    });
    await flush(6);
    const event = clickLink("/app/items/7");
    expect(event.defaultPrevented).toBe(true);
    await flush(6);
    expect(globalThis.location.pathname).toBe("/app/items/7");
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).toContain(
      "/assets/pages/item.js",
    );
    expect(fetchHtml).not.toHaveBeenCalled();
    expect(clickLink("/guide").defaultPrevented).toBe(false);
    expect(clickLink("/app/print").defaultPrevented).toBe(false);
    expect(clickLink("/admin").defaultPrevented).toBe(false);
    uninstall();
  });

  it("keeps document navigation from a static page into the spa scope", async () => {
    const { fetchHtml, uninstall } = setup({
      body: '<main>home</main><a href="/app/items">app</a><a href="/guide">guide</a><a href="/about">about</a><a href="/missing">missing</a>',
      url: "/",
    });
    expect(clickLink("/app/items").defaultPrevented).toBe(false);
    expect(clickLink("/about").defaultPrevented).toBe(false);
    expect(clickLink("/missing").defaultPrevented).toBe(false);
    expect(clickLink("/guide").defaultPrevented).toBe(true);
    await flush(6);
    expect(fetchHtml).toHaveBeenCalledWith("/guide");
    expect(document.body.textContent).toContain("fetched /guide");
    uninstall();
  });

  it("prefetches a declared same-scope page on hover and focus only", async () => {
    const declaredRoutes: typeof spaRoutes = [];
    for (const route of spaRoutes) {
      declaredRoutes.push(
        route.pattern === "/app/items/[id]"
          ? { ...route, prefetch: { freshFor: "30s", on: "intent" } as const }
          : route,
      );
    }
    const { imported, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div><a href="/app/items/7">item</a><a href="/guide">guide</a>',
      routes: declaredRoutes,
      url: "/app/items",
    });
    await flush(6);
    imported.length = 0;
    document
      .querySelector('a[href="/app/items/7"]')
      ?.dispatchEvent(new Event("pointerover", { bubbles: true }));
    document
      .querySelector('a[href="/guide"]')
      ?.dispatchEvent(new Event("focusin", { bubbles: true }));
    document.body.dispatchEvent(new Event("pointerover", { bubbles: true }));
    await flush(6);
    expect(imported).toEqual(["/assets/pages/item.js"]);
    uninstall();
  });

  it("does not prefetch by default, and still navigates", async () => {
    const { imported, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div><a href="/app/items/7">item</a>',
      url: "/app/items",
    });
    await flush(6);
    imported.length = 0;
    const anchor = document.querySelector('a[href="/app/items/7"]');
    anchor?.dispatchEvent(new Event("pointerover", { bubbles: true }));
    anchor?.dispatchEvent(new Event("focusin", { bubbles: true }));
    anchor?.dispatchEvent(new Event("touchstart", { bubbles: true }));
    await flush(6);
    expect(imported).toEqual([]);
    expect(clickLink("/app/items/7").defaultPrevented).toBe(true);
    await flush(6);
    expect(globalThis.location.pathname).toBe("/app/items/7");
    expect(imported).toEqual(["/assets/pages/item.js"]);
    uninstall();
  });

  it("restores scroll on back and reloads the document when leaving the scope", async () => {
    const { fallback, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div><a href="/app/items/7">item</a>',
      url: "/app/items",
    });
    await flush(6);
    Object.defineProperty(globalThis, "scrollY", { configurable: true, value: 240 });
    clickLink("/app/items/7");
    await flush(6);
    globalThis.history.back();
    await flush(6);
    expect(globalThis.location.pathname).toBe("/app/items");
    expect(globalThis.scrollTo).toHaveBeenCalledWith(0, 240);
    globalThis.history.pushState(null, "", "/guide");
    globalThis.dispatchEvent(new PopStateEvent("popstate"));
    await flush(6);
    expect(fallback).toHaveBeenCalledWith("/guide");
    uninstall();
  });

  it("saves scroll position into history state while scrolling", async () => {
    const { uninstall } = setup({
      body: '<div data-kamski-client-root=""></div>',
      url: "/app/items",
    });
    await flush(6);
    Object.defineProperty(globalThis, "scrollY", { configurable: true, value: 512 });
    globalThis.dispatchEvent(new Event("scroll"));
    expect((globalThis.history.state as { kamskiScroll: number }).kamskiScroll).toBe(512);
    globalThis.dispatchEvent(new Event("scroll"));
    expect((globalThis.history.state as { kamskiScroll: number }).kamskiScroll).toBe(512);
    uninstall();
  });
});

describe("spa scroll and redirects", () => {
  it("scrolls to a hash target after an spa transition", async () => {
    const { uninstall } = setup({
      body: '<div data-kamski-client-root=""></div><div id="details">details</div><a href="/app/items/7#details">item</a><a href="/app/items/8#missing">other</a>',
      url: "/app/items",
    });
    await flush(6);
    const target = document.querySelector<HTMLElement>("#details");
    if (target === null) {
      throw new TypeError("hash target missing");
    }
    const scrollIntoView = vi.fn();
    target.scrollIntoView = scrollIntoView;
    clickLink("/app/items/7#details");
    await flush(6);
    expect(scrollIntoView).toHaveBeenCalled();
    clickLink("/app/items/8#missing");
    await flush(6);
    expect(globalThis.scrollTo).toHaveBeenCalledWith(0, 0);
    uninstall();
  });

  it("replaces history for a redirect inside the scope and falls back outside it", async () => {
    let mode = "inside";
    const { fallback, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div><a href="/app/items/7">item</a>',
      importModule: async (src: string) => {
        if (src.includes("item.js") && mode !== "none") {
          return {
            default: () => <main>never</main>,
            page: { load: () => redirect(mode === "inside" ? "/app/items" : "/guide") },
          };
        }
        return pageModule(src);
      },
      url: "/app/items",
    });
    await flush(6);
    clickLink("/app/items/7");
    await flush(6);
    expect(globalThis.location.pathname).toBe("/app/items");
    expect(fallback).not.toHaveBeenCalled();
    mode = "outside";
    clickLink("/app/items/7");
    await flush(6);
    expect(fallback).toHaveBeenCalledWith("/guide");
    mode = "none";
    uninstall();
  });

  it("falls back to a document load for a cross-origin redirect", async () => {
    const { fallback, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div>',
      importModule: async () => ({
        default: () => <main>never</main>,
        page: { load: () => redirect("https://example.com/login") },
      }),
      url: "/app/items",
    });
    await flush(6);
    expect(fallback).toHaveBeenCalledWith("https://example.com/login");
    uninstall();
  });

  it("falls back when an spa transition has no client root to render into", async () => {
    const { fallback, uninstall } = setup({
      body: '<main>shell without root</main><a href="/app/items/7">item</a>',
      url: "/app/items",
    });
    expect(clickLink("/app/items/7").defaultPrevented).toBe(true);
    await flush(6);
    expect(fallback).toHaveBeenCalledWith("/app/items/7");
    uninstall();
  });

  it("logs a boot render that cannot start", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    document.head.innerHTML = "<title>Shell</title>";
    document.body.innerHTML = '<div data-kamski-client-root=""></div>';
    const root = document.querySelector<HTMLElement>("[data-kamski-client-root]");
    if (root === null) {
      throw new TypeError("client root missing");
    }
    root.setAttribute = () => {
      throw new Error("root gone");
    };
    globalThis.history.pushState(null, "", "/app/items");
    const uninstall = installClientNavigation({
      title: "App",
      fallback: vi.fn(),
      fetchHtml: vi.fn(async () => ""),
      importModule: async () => pageModule("x"),
      lang: "en",
      routes,
    });
    await flush(6);
    expect(log).toHaveBeenCalled();
    uninstall();
  });
});

describe("spa prefetch and boot edges", () => {
  it("does not prefetch without a renderer or across origins", async () => {
    const bare = setup({
      body: '<main>shell</main><a href="/app/items/7">item</a>',
      url: "/app/items",
    });
    document
      .querySelector('a[href="/app/items/7"]')
      ?.dispatchEvent(new Event("pointerover", { bubbles: true }));
    await flush(6);
    expect(bare.imported).toEqual([]);
    bare.uninstall();
    const { imported, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div><a href="https://example.com/app/items/7">away</a>',
      url: "/app/items",
    });
    await flush(6);
    imported.length = 0;
    document.querySelector("a")?.dispatchEvent(new Event("pointerover", { bubbles: true }));
    await flush(6);
    expect(imported).toEqual([]);
    uninstall();
  });

  it("does not boot when the shell has no client root", async () => {
    const { imported, uninstall } = setup({ body: "<main>static</main>", url: "/app/items" });
    await flush(6);
    expect(imported).toEqual([]);
    uninstall();
  });

  it("installClientNavigation stops intercepting and prefetching after uninstall", async () => {
    const { imported, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div><a href="/app/items/7">item</a>',
      url: "/app/items",
    });
    await flush(6);
    uninstall();
    imported.length = 0;
    const anchor = document.querySelector("a");
    anchor?.dispatchEvent(new Event("pointerover", { bubbles: true }));
    anchor?.dispatchEvent(new Event("focusin", { bubbles: true }));
    anchor?.dispatchEvent(new Event("touchstart", { bubbles: true }));
    await flush(6);
    expect(imported).toEqual([]);
    expect(clickLink("/app/items/7").defaultPrevented).toBe(false);
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).toBe("");
  });

  it("installClientNavigation boots with the shell search and hash", async () => {
    const seen: string[] = [];
    const { uninstall } = setup({
      body: '<div data-kamski-client-root=""></div>',
      importModule: async () => ({
        default: () => <main>items</main>,
        page: {
          load: async (ctx: { searchParams: { tab?: string } }) => {
            seen.push(ctx.searchParams.tab ?? "");
            return {};
          },
          searchParams: v.object({ tab: v.optional(v.string()) }),
        },
      }),
      url: "/app/items?tab=info#top",
    });
    await flush(6);
    expect(seen).toEqual(["info"]);
    uninstall();
  });
});

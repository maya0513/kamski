// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installClientNavigation, navigate } from "../src/client/navigation.ts";
import type { ClientRoute } from "../src/routing/navigation.ts";

const routes: ClientRoute[] = [
  { layout: "/", navigation: "client", pattern: "/", render: "static" },
  { layout: "/", navigation: "client", pattern: "/guide", render: "static" },
  { layout: "/", navigation: "document", pattern: "/about", render: "server" },
  {
    layout: "/app",
    navigation: "spa",
    pattern: "/app/items",
    render: "client",
    src: "/assets/pages/items.js",
  },
  {
    layout: "/app",
    navigation: "spa",
    pattern: "/app/items/[id]",
    render: "client",
    src: "/assets/pages/item.js",
  },
  {
    layout: "/app",
    navigation: "document",
    pattern: "/app/print",
    render: "client",
    src: "/assets/pages/print.js",
  },
  {
    layout: "/admin",
    navigation: "spa",
    pattern: "/admin",
    render: "client",
    src: "/assets/pages/admin.js",
  },
];

const html = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body>${body}</body></html>`;

async function flush(rounds = 6): Promise<void> {
  if (rounds === 0) {
    return;
  }
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  await flush(rounds - 1);
}

function pageModule(label: string): unknown {
  return { default: () => <main>{label}</main>, page: { title: label } };
}

function setup(options: {
  body: string;
  importModule?(src: string): Promise<unknown>;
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
    routes,
  });
  return { fallback, fetchHtml, imported, uninstall };
}

function clickLink(href: string): MouseEvent {
  const anchor = document.querySelector(`a[href="${href}"]`);
  if (anchor === null) {
    throw new TypeError(`link ${href} missing`);
  }
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  anchor.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  vi.spyOn(globalThis, "scrollTo").mockImplementation(() => undefined);
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("programmatic navigate", () => {
  it("moves inside the spa scope and replaces history on request", async () => {
    const { uninstall } = setup({
      body: '<div data-kamski-client-root=""></div>',
      url: "/app/items",
    });
    await flush();
    navigate("/app/items/7");
    await flush();
    expect(globalThis.location.pathname).toBe("/app/items/7");
    navigate("/app/items", { replace: true });
    await flush();
    expect(globalThis.location.pathname).toBe("/app/items");
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).toContain(
      "/assets/pages/items.js",
    );
    uninstall();
  });

  it("falls back to a document load outside the scope and across origins", async () => {
    const { fallback, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div>',
      url: "/app/items",
    });
    await flush();
    navigate("/guide");
    navigate("https://example.com/app/items");
    await flush();
    expect(fallback).toHaveBeenCalledWith("/guide");
    expect(fallback).toHaveBeenCalledWith("https://example.com/app/items");
    uninstall();
  });

  it("swaps html for a client-navigation target and falls back on replace", async () => {
    const { fallback, fetchHtml, uninstall } = setup({
      body: "<main>home</main>",
      url: "/",
    });
    navigate("/guide");
    await flush();
    expect(fetchHtml).toHaveBeenCalledWith("/guide");
    navigate("/", { replace: true });
    await flush();
    expect(fallback).toHaveBeenCalledWith("/");
    uninstall();
  });
});

describe("client navigation with a route table", () => {
  it("installClientNavigation restores scroll after a popstate html swap", async () => {
    const { fetchHtml, uninstall } = setup({
      body: '<main>home</main><a href="/guide">guide</a>',
      url: "/",
    });
    clickLink("/guide");
    await flush();
    expect(fetchHtml).toHaveBeenCalledWith("/guide");
    globalThis.history.replaceState({ kamskiScroll: 90 }, "", "/guide");
    globalThis.history.pushState(null, "", "/");
    vi.mocked(globalThis.scrollTo).mockClear();
    globalThis.history.back();
    await flush();
    expect(globalThis.scrollTo).toHaveBeenCalledWith(0, 90);
    expect(globalThis.scrollTo).not.toHaveBeenCalledWith(0, 0);
    uninstall();
  });

  it("scrolls to the top on popstate without a saved position", async () => {
    const { uninstall } = setup({
      body: '<div data-kamski-client-root=""></div>',
      url: "/app/items",
    });
    await flush();
    globalThis.history.replaceState({ other: true }, "", "/app/items/7");
    globalThis.dispatchEvent(new PopStateEvent("popstate", { state: { other: true } }));
    await flush();
    expect(globalThis.scrollTo).toHaveBeenCalledWith(0, 0);
    globalThis.history.replaceState(null, "", "/app/items");
    globalThis.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    globalThis.dispatchEvent(new PopStateEvent("popstate", { state: "plain" }));
    await flush();
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).toContain(
      "/assets/pages/items.js",
    );
    uninstall();
  });

  it("falls back when a popstate target declares document navigation", async () => {
    const { fallback, uninstall } = setup({ body: "<main>home</main>", url: "/" });
    globalThis.history.pushState(null, "", "/about");
    globalThis.dispatchEvent(new PopStateEvent("popstate"));
    await flush();
    expect(fallback).toHaveBeenCalledWith("/about");
    uninstall();
  });

  it("swaps html on popstate into a client-navigation page from an unknown page", async () => {
    const { fetchHtml, uninstall } = setup({ body: "<main>missing</main>", url: "/missing" });
    globalThis.history.pushState(null, "", "/guide");
    globalThis.dispatchEvent(new PopStateEvent("popstate"));
    await flush();
    expect(fetchHtml).toHaveBeenCalledWith("/guide");
    uninstall();
  });
});

describe("navigate without installed client navigation", () => {
  it("loads the document directly, honoring replace", () => {
    const assign = vi.fn();
    const replace = vi.fn();
    const original = globalThis.location;
    vi.stubGlobal("location", { assign, href: original.href, replace });
    try {
      navigate("/account");
      navigate("/login", { replace: true });
      expect(assign).toHaveBeenCalledWith("/account");
      expect(replace).toHaveBeenCalledWith("/login");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

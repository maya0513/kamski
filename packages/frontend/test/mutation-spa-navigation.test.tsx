// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installClientNavigation, navigate } from "../src/client/navigation.ts";
import type { ClientRoute } from "../src/routing/navigation.ts";

const routes: ClientRoute[] = [
  { layout: "/", navigation: "client", pattern: "/", render: "static" },
  { layout: "/", navigation: "client", pattern: "/guide", render: "static" },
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
];

const html = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body>${body}</body></html>`;

async function flush(rounds = 8): Promise<void> {
  if (rounds === 0) {
    return;
  }
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  await flush(rounds - 1);
}

function setup(options: {
  body: string;
  importModule?(src: string): Promise<unknown>;
  routes?: readonly ClientRoute[] | null;
  url: string;
}) {
  document.head.innerHTML = "<title>Shell</title>";
  document.body.innerHTML = options.body;
  globalThis.history.pushState(null, "", options.url);
  const fallback = vi.fn(),
    remount = vi.fn(),
    imported: string[] = [];
  const fetchHtml = vi.fn(async (url: string): Promise<string> => {
    await Promise.resolve();
    return html(url, `<main>fetched ${url}</main>`);
  });
  const uninstall = installClientNavigation({
    fallback,
    fetchHtml,
    importModule: async (src: string) => {
      imported.push(src);
      if (options.importModule !== undefined) {
        return options.importModule(src);
      }
      return { default: () => <main>{src}</main>, page: { title: src } };
    },
    lang: "en",
    remount,
    routes: options.routes === null ? undefined : (options.routes ?? routes),
    title: "App",
  });
  return { fallback, fetchHtml, imported, remount, uninstall };
}

beforeEach(() => {
  vi.spyOn(globalThis, "scrollTo").mockImplementation(() => undefined);
});

function query(selector: string): Element {
  const el = document.querySelector(selector);
  if (el === null) {
    throw new TypeError("missing element");
  }
  return el;
}

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("programmatic navigation history", () => {
  it("navigate pushes and replaces spa entries with exact scroll state", async () => {
    const { uninstall } = setup({
      body: '<div data-kamski-client-root=""></div>',
      url: "/app/items",
    });
    await flush();
    const push = vi.spyOn(globalThis.history, "pushState"),
      replace = vi.spyOn(globalThis.history, "replaceState"),
      assign = vi.spyOn(globalThis.location, "assign").mockImplementation(() => undefined);
    vi.mocked(globalThis.scrollTo).mockClear();
    navigate("/app/items/7");
    await flush();
    expect(push).toHaveBeenCalledWith({ kamskiScroll: 0 }, "", "/app/items/7");
    expect(assign).not.toHaveBeenCalled();
    expect(globalThis.scrollTo).toHaveBeenCalledTimes(1);
    expect(globalThis.scrollTo).toHaveBeenCalledWith(0, 0);
    push.mockClear();
    replace.mockClear();
    navigate("/app/items", { replace: true });
    await flush();
    expect(replace).toHaveBeenCalledWith({ kamskiScroll: 0 }, "", "/app/items");
    expect(push).not.toHaveBeenCalled();
    const event = new CustomEvent("kamski:navigate", {
      cancelable: true,
      detail: { replace: false, url: "/app/items/9" },
    });
    globalThis.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await flush();
    expect(globalThis.location.pathname).toBe("/app/items/9");
    uninstall();
  });

  it("navigate pushes a scroll state for client swaps only with a route table", async () => {
    const withRoutes = setup({ body: "<main>home</main>", url: "/" });
    const push = vi.spyOn(globalThis.history, "pushState");
    navigate("/guide");
    await flush();
    expect(push).toHaveBeenCalledWith({ kamskiScroll: 0 }, "", "/guide");
    expect(globalThis.location.pathname).toBe("/guide");
    withRoutes.uninstall();
    const without = setup({ body: "<main>home</main>", routes: null, url: "/" });
    push.mockClear();
    navigate("/guide");
    await flush();
    expect(push).toHaveBeenCalledWith(null, "", "/guide");
    without.uninstall();
  });

  it("navigate does not fall back for a superseded document swap", async () => {
    document.head.innerHTML = "<title>Shell</title>";
    document.body.innerHTML = "<main>home</main>";
    globalThis.history.pushState(null, "", "/");
    const fallback = vi.fn(),
      pending: ((value: string) => void)[] = [];
    const uninstall = installClientNavigation({
      fallback,
      fetchHtml: async (url: string) =>
        new Promise<string>((resolve) => {
          pending.push((value: string) => {
            resolve(value || html(url, `<main>${url}</main>`));
          });
        }),
      lang: "en",
      remount: vi.fn(),
      routes,
    });
    navigate("/guide");
    navigate("/");
    pending[1]?.("");
    await flush();
    pending[0]?.("");
    await flush();
    expect(fallback).not.toHaveBeenCalled();
    uninstall();
  });

  it("navigate saves scroll before a pushed client swap with routes only", async () => {
    const first = setup({ body: "<main>home</main>", url: "/" });
    const replace = vi.spyOn(globalThis.history, "replaceState");
    navigate("/guide");
    await flush();
    expect(replace).toHaveBeenCalledWith(
      { kamskiScroll: globalThis.scrollY },
      "",
      globalThis.location.href.replace("/guide", "/"),
    );
    first.uninstall();
    const second = setup({ body: "<main>home</main>", routes: null, url: "/" });
    replace.mockClear();
    navigate("/guide");
    await flush();
    expect(replace).not.toHaveBeenCalled();
    second.uninstall();
    const third = setup({ body: "<main>guide</main>", url: "/guide" });
    replace.mockClear();
    globalThis.history.pushState(null, "", "/");
    replace.mockClear();
    globalThis.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    await flush();
    expect(replace).not.toHaveBeenCalled();
    third.uninstall();
  });
});

describe("install and uninstall listeners", () => {
  it("installClientNavigation sets manual scroll restoration only with routes and saves on scroll", async () => {
    globalThis.history.scrollRestoration = "auto";
    const add = vi.spyOn(globalThis, "addEventListener");
    const first = setup({ body: "<main>home</main>", url: "/" });
    expect(globalThis.history.scrollRestoration).toBe("manual");
    expect(add).toHaveBeenCalledWith("scroll", expect.any(Function), { passive: true });
    const replace = vi.spyOn(globalThis.history, "replaceState");
    globalThis.history.pushState({ kamskiScroll: globalThis.scrollY }, "", "/");
    replace.mockClear();
    globalThis.dispatchEvent(new Event("scroll"));
    expect(replace).not.toHaveBeenCalled();
    globalThis.history.pushState({ kamskiScroll: globalThis.scrollY + 10 }, "", "/");
    globalThis.dispatchEvent(new Event("scroll"));
    expect(replace).toHaveBeenCalledTimes(1);
    first.uninstall();
    globalThis.history.scrollRestoration = "auto";
    const second = setup({ body: "<main>home</main>", routes: null, url: "/" });
    expect(globalThis.history.scrollRestoration).toBe("auto");
    replace.mockClear();
    globalThis.dispatchEvent(new Event("scroll"));
    expect(replace).not.toHaveBeenCalled();
    second.uninstall();
  });

  it("installClientNavigation removes prefetch, navigate, and scroll listeners on uninstall", async () => {
    const { fallback, imported, uninstall } = setup({
      body: '<div data-kamski-client-root=""></div><a href="/app/items/7">item</a>',
      url: "/app/items",
    });
    await flush();
    const anchor = query("a");
    imported.length = 0;
    anchor.dispatchEvent(new Event("focusin", { bubbles: true }));
    await flush();
    expect(imported).toEqual(["/assets/pages/item.js"]);
    uninstall();
    imported.length = 0;
    anchor.dispatchEvent(new Event("pointerover", { bubbles: true }));
    anchor.dispatchEvent(new Event("focusin", { bubbles: true }));
    globalThis.dispatchEvent(
      new CustomEvent("kamski:navigate", { detail: { replace: false, url: "/guide" } }),
    );
    const replace = vi.spyOn(globalThis.history, "replaceState");
    globalThis.dispatchEvent(new Event("scroll"));
    await flush();
    expect(imported).toEqual([]);
    expect(fallback).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("installClientNavigation does not boot a client page without a root", async () => {
    const { fallback, uninstall } = setup({ body: "<main>shell</main>", url: "/app/items" });
    await flush();
    expect(fallback).not.toHaveBeenCalled();
    uninstall();
  });

  it("installClientNavigation boots with the shell search and hash", async () => {
    const seen: string[] = [];
    const { uninstall } = setup({
      body: '<div data-kamski-client-root=""></div>',
      importModule: async () => ({
        default: () => <main>items</main>,
        page: {
          load: async (ctx: { searchParams: URLSearchParams }) => {
            seen.push(ctx.searchParams.get("tab") ?? "");
            return {};
          },
        },
      }),
      url: "/app/items?tab=info#top",
    });
    await flush();
    expect(seen).toEqual(["info"]);
    uninstall();
  });

  it("installClientNavigation keeps the shell loading state at boot", async () => {
    const { uninstall } = setup({
      body: '<div data-kamski-client-root=""><p>shell loading</p></div>',
      importModule: async () => ({
        default: () => <main>items</main>,
        page: {
          load: async () => new Promise(() => {}),
          loading: () => <p>loading items</p>,
        },
      }),
      url: "/app/items",
    });
    await flush();
    expect(document.body.textContent).toContain("shell loading");
    expect(document.body.textContent).not.toContain("loading items");
    uninstall();
  });
});

describe("spa alternate links and pop scroll", () => {
  it("installClientNavigation syncs alternate links on a spa transition", async () => {
    document.head.innerHTML =
      '<title>Shell</title><link rel="alternate" hreflang="ja" href="/ja/app/items">';
    document.body.innerHTML = '<div data-kamski-client-root=""></div>';
    globalThis.history.pushState(null, "", "/app/items");
    const uninstall = installClientNavigation({
      fallback: vi.fn(),
      i18n: { defaultLocale: "en", locales: ["en", "ja"], prefixDefaultLocale: false },
      importModule: async (src: string) => ({
        default: () => <main>{src}</main>,
        page: { title: src },
      }),
      lang: "en",
      routes,
      title: "App",
    });
    await flush();
    navigate("/app/items/7");
    await flush();
    expect(document.head.querySelector("link[hreflang]")?.getAttribute("href")).toContain(
      "/ja/app/items/7",
    );
    uninstall();
  });

  it("installClientNavigation restores scroll only when the pop target is still current", async () => {
    const releases: ((value: unknown) => void)[] = [];
    const { uninstall } = setup({
      body: '<div data-kamski-client-root=""></div>',
      importModule: async () => ({
        default: () => <main>page</main>,
        page: {
          load: async () =>
            new Promise((resolve) => {
              releases.push(resolve);
            }),
          title: "Page",
        },
      }),
      url: "/app/items",
    });
    await flush();
    releases[0]?.({});
    await flush();
    globalThis.history.pushState({ kamskiScroll: 90 }, "", "/app/items/7");
    const replace = vi.spyOn(globalThis.history, "replaceState");
    vi.mocked(globalThis.scrollTo).mockClear();
    globalThis.dispatchEvent(new PopStateEvent("popstate", { state: { kamskiScroll: 90 } }));
    await flush();
    expect(replace).not.toHaveBeenCalled();
    expect(globalThis.scrollTo).not.toHaveBeenCalled();
    navigate("/app/items");
    await flush();
    releases[1]?.({});
    await flush();
    expect(globalThis.scrollTo).not.toHaveBeenCalledWith(0, 90);
    releases[2]?.({});
    await flush();
    uninstall();
  });
});

describe("installClientNavigation document swap scroll", () => {
  it("installClientNavigation restores scroll after a popstate document swap", async () => {
    const { uninstall } = setup({ body: "<main>home</main>", url: "/" });
    navigate("/guide");
    await flush();
    globalThis.history.replaceState({ kamskiScroll: 90 }, "", "/guide");
    globalThis.history.pushState(null, "", "/");
    vi.mocked(globalThis.scrollTo).mockClear();
    globalThis.dispatchEvent(new PopStateEvent("popstate", { state: { kamskiScroll: 90 } }));
    await flush();
    expect(globalThis.scrollTo).toHaveBeenCalledWith(0, 90);
    expect(globalThis.scrollTo).not.toHaveBeenCalledWith(0, 0);
    uninstall();
  });
});

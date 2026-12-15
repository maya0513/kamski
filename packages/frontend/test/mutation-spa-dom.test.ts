// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  decideNavigation,
  fetchNavigationHtml,
  sanitizeDocument,
  saveScroll,
  scrollFor,
  scrollFromState,
} from "../src/client/navigation-dom.ts";
import { splitClientLocale, type ClientRouteMatch } from "../src/client/route-table.ts";
import { clientPageSlug, navigationSpread } from "../src/routing/navigation.ts";
import { routeModule } from "../src/routing/page-declaration.ts";
import { assertRouteModuleDeclarations } from "../src/routing/page-validation.ts";
import { assetCacheControl } from "../src/routing/security-headers.ts";

const component = (): null => null;

function match(render: string, navigation: string, layout = "/app"): ClientRouteMatch {
  return {
    locale: "en",
    params: {},
    pathname: "/x",
    route: {
      layout,
      navigation: navigation as ClientRouteMatch["route"]["navigation"],
      pattern: "/x",
      render: render as ClientRouteMatch["route"]["render"],
    },
  };
}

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
  vi.unstubAllGlobals();
});

describe("decideNavigation", () => {
  it("separates spa, swap, and document transitions", () => {
    const spa = match("client", "spa"),
      swap = match("static", "swap"),
      doc = match("server", "document"),
      clientDoc = match("client", "document");
    expect(decideNavigation(spa, match("client", "spa"), true)).toBe("spa");
    expect(decideNavigation(spa, swap, true)).toBe("document");
    expect(decideNavigation(spa, null, true)).toBe("document");
    expect(decideNavigation(swap, clientDoc, true)).toBe("document");
    expect(decideNavigation(null, clientDoc, true)).toBe("document");
    expect(decideNavigation(null, swap, true)).toBe("swap");
    expect(decideNavigation(swap, swap, true)).toBe("swap");
    expect(decideNavigation(doc, swap, true)).toBe("document");
    expect(decideNavigation(doc, doc, true)).toBe("document");
    expect(decideNavigation(spa, swap, false)).toBe("swap");
  });
});

describe("sanitizeDocument unsafe urls", () => {
  it("keeps safe j and d urls and unsafe text in other attributes", () => {
    const doc = document.implementation.createHTMLDocument("t");
    doc.body.innerHTML = [
      '<a href="docs/page">a</a>',
      '<a href="javascript">b</a>',
      '<a href="data:text/plain,hi">c</a>',
      '<a href="DATA:text/html,evil">d</a>',
      '<p title="javascript:evil()">e</p>',
      '<img src="data:image/png;base64,AA" alt="">',
    ].join("");
    sanitizeDocument(doc);
    const hrefs = [...doc.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["docs/page", "javascript", "data:text/plain,hi", null]);
    expect(doc.querySelector("p")?.getAttribute("title")).toBe(
      `${String.fromCodePoint(106)}avascript:evil()`,
    );
    expect(doc.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AA");
  });

  it("removes lowercase embedded tags in svg content", () => {
    const doc = document.implementation.createHTMLDocument("t");
    doc.body.innerHTML =
      "<svg><base></base><embed></embed><iframe></iframe><object></object><circle></circle></svg>";
    sanitizeDocument(doc);
    expect(doc.querySelector("base")).toBeNull();
    expect(doc.querySelector("embed")).toBeNull();
    expect(doc.querySelector("iframe")).toBeNull();
    expect(doc.querySelector("object")).toBeNull();
    expect(doc.querySelector("circle")).not.toBeNull();
  });
});

describe("scroll state", () => {
  it("reads only a numeric kamskiScroll from a plain object state", () => {
    expect(scrollFromState({ kamskiScroll: 42 })).toBe(42);
    expect(scrollFromState({ kamskiScroll: "42" })).toBeUndefined();
    expect(scrollFromState(null)).toBeUndefined();
    expect(scrollFromState("42")).toBeUndefined();
    const fn = Object.assign(() => undefined, { kamskiScroll: 42 });
    expect(scrollFromState(fn)).toBeUndefined();
  });

  it("saves scroll with an exact history entry", () => {
    const replace = vi.spyOn(globalThis.history, "replaceState");
    globalThis.history.pushState({ other: 1 }, "", "/here?x=1");
    replace.mockClear();
    saveScroll();
    expect(replace).toHaveBeenCalledWith(
      { kamskiScroll: globalThis.scrollY, other: 1 },
      "",
      globalThis.location.href,
    );
    const fn = Object.assign(() => undefined, { other: 2 });
    globalThis.history.pushState(fn, "", "/here");
    replace.mockClear();
    saveScroll();
    expect(replace).toHaveBeenCalledWith(
      { kamskiScroll: globalThis.scrollY },
      "",
      globalThis.location.href,
    );
  });

  it("scrolls to the top for a bare hash and to a named target", () => {
    const scrollTo = vi.spyOn(globalThis, "scrollTo").mockImplementation(() => undefined);
    document.body.innerHTML = '<p id="">empty</p><p id="target">target</p>';
    const empty = query('[id=""]'),
      target = query("#target");
    const emptyView = vi.fn(),
      targetView = vi.fn();
    Object.assign(empty, { scrollIntoView: emptyView });
    Object.assign(target, { scrollIntoView: targetView });
    globalThis.history.pushState(null, "", "/here");
    scrollFor("/here#");
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    expect(emptyView).not.toHaveBeenCalled();
    scrollFor("/here#target");
    expect(targetView).toHaveBeenCalledTimes(1);
    scrollFor("/here", 77);
    expect(scrollTo).toHaveBeenCalledWith(0, 77);
  });
});

describe("fetchNavigationHtml", () => {
  it("rejects failed, non-html, and cross-origin responses with exact errors", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    globalThis.history.pushState(null, "", "/here");
    fetchMock.mockResolvedValueOnce(new Response("no", { status: 503 }));
    await expect(fetchNavigationHtml("/next")).rejects.toThrow(
      "navigation fetch answered status 503",
    );
    fetchMock.mockResolvedValueOnce(
      new Response("{}", { headers: { "content-type": "application/json" } }),
    );
    await expect(fetchNavigationHtml("/next")).rejects.toThrow(
      "navigation fetch did not return HTML",
    );
    fetchMock.mockResolvedValueOnce(
      new Response("<p>x</p>", { headers: { "content-type": "xtext/html" } }),
    );
    await expect(fetchNavigationHtml("/next")).rejects.toThrow(
      "navigation fetch did not return HTML",
    );
    const cross = new Response("<p>x</p>", { headers: { "content-type": "text/html" } });
    Object.defineProperty(cross, "url", { value: "https://other.example/next" });
    fetchMock.mockResolvedValueOnce(cross);
    await expect(fetchNavigationHtml("/next")).rejects.toThrow(
      "navigation fetch redirected to another origin",
    );
    fetchMock.mockResolvedValueOnce(
      new Response("<p>ok</p>", { headers: { "content-type": "text/html; charset=utf-8" } }),
    );
    await expect(fetchNavigationHtml("/next")).resolves.toBe("<p>ok</p>");
    expect(fetchMock).toHaveBeenCalledWith("/next", {
      headers: { "x-kamski-navigation": "1" },
    });
  });
});

describe("splitClientLocale", () => {
  const i18n = { defaultLocale: "en", locales: ["en", "ja"], prefixDefaultLocale: false };
  it("normalizes locale roots and doubled slashes", () => {
    expect(splitClientLocale("/ja", "en", i18n)).toEqual({ locale: "ja", path: "/" });
    expect(splitClientLocale("/ja/", "en", i18n)).toEqual({ locale: "ja", path: "/" });
    expect(splitClientLocale("/ja//items", "en", i18n)).toEqual({
      locale: "ja",
      path: "/items",
    });
    expect(splitClientLocale("/ja/items/", "en", i18n)).toEqual({
      locale: "ja",
      path: "/items",
    });
    expect(splitClientLocale("/", "en", i18n)).toEqual({ locale: "en", path: "/" });
  });
});

describe("navigation declaration helpers", () => {
  it("pins the client page slug and loader spread conditions", () => {
    expect(clientPageSlug("/app/items/[id]")).toBe("app-items-_id_-9wgb96");
    expect(clientPageSlug("/")).toBe("index-3t1w");
    const base = { islandCount: 0, loaderSrc: "/loader.js", navigation: "swap" as const };
    expect(navigationSpread(base)).toEqual({ navigationSrc: "/loader.js" });
    expect(navigationSpread({ ...base, clientPage: false })).toEqual({
      navigationSrc: "/loader.js",
    });
    expect(navigationSpread({ ...base, clientPage: true })).toEqual({});
    expect(navigationSpread({ ...base, islandCount: 1 })).toEqual({});
    expect(navigationSpread({ ...base, navigation: "spa" })).toEqual({});
    expect(navigationSpread({ ...base, loaderSrc: undefined })).toEqual({});
  });

  it("rejects declaration fields beside the component", () => {
    for (const key of ["navigation", "loading", "error", "mode", "prerender"]) {
      expect(() => routeModule({ default: component, [key]: "x" })).toThrow(
        `page module exports ${key} beside the component`,
      );
    }
  });

  it("allows swap navigation on static and server pages", () => {
    expect(() => {
      assertRouteModuleDeclarations("/a", {
        default: component,
        navigation: "swap",
        render: "static",
      });
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/a", {
        default: component,
        navigation: "swap",
        render: "server",
      });
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/a", {
        default: component,
        navigation: "swap",
        render: "client",
      });
    }).toThrow('declares navigation "swap"');
  });

  it("gives immutable caching only to shared chunk file names", () => {
    expect(assetCacheControl("assets/shared-abc_1.js")).toBe("public, max-age=31536000, immutable");
    expect(assetCacheControl("assets/xshared-abc.js")).toBe("public, max-age=3600");
    expect(assetCacheControl("assets/shared-abc.js.js")).toBe("public, max-age=3600");
    expect(assetCacheControl("assets/pages/item.js")).toBe("public, max-age=3600");
    expect(assetCacheControl("shared-abc.js")).toBeUndefined();
  });
});

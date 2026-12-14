import { describe, expect, it } from "vite-plus/test";
import {
  isSpaRoute,
  matchClientRoute,
  sameSpaScope,
  splitClientLocale,
} from "../src/client/route-table.ts";
import {
  clientPageSlug,
  clientPageSrc,
  clientRouteTable,
  effectiveNavigation,
  type ClientRoute,
} from "../src/routing/navigation.ts";

const routes: ClientRoute[] = [
  { layout: "/", navigation: "client", pattern: "/", render: "static" },
  {
    layout: "/app",
    navigation: "spa",
    pattern: "/app/items/[id]",
    render: "client",
    src: "/assets/pages/item.js",
  },
  {
    layout: "/app",
    navigation: "spa",
    pattern: "/app/items/new",
    render: "client",
    src: "/assets/pages/new.js",
  },
  {
    layout: "/app",
    navigation: "spa",
    pattern: "/app/[...rest]",
    render: "client",
    src: "/assets/pages/rest.js",
  },
  { layout: "/", navigation: "document", pattern: "/about", render: "server" },
];

describe("effectiveNavigation", () => {
  it("prefers the declared navigation", () => {
    expect(effectiveNavigation("client", "document", true)).toBe("document");
    expect(effectiveNavigation("static", "client", false)).toBe("client");
  });

  it("defaults browser-rendered pages to spa routing", () => {
    expect(effectiveNavigation("client", undefined, undefined)).toBe("spa");
    expect(effectiveNavigation("client", undefined, false)).toBe("spa");
  });

  it("defaults other pages from the clientNavigation config", () => {
    expect(effectiveNavigation("static", undefined, true)).toBe("client");
    expect(effectiveNavigation("server", undefined, false)).toBe("document");
    expect(effectiveNavigation("server", undefined, undefined)).toBe("document");
  });
});

describe("clientPageSlug", () => {
  it("names the root page index and keeps dynamic segments distinct", () => {
    expect(clientPageSlug("/")).toMatch(/^index-[a-z0-9]+$/u);
    expect(clientPageSlug("/app/items/[id]")).toMatch(/^app-items-_id_-[a-z0-9]+$/u);
    expect(clientPageSlug("/a-b")).not.toBe(clientPageSlug("/a/b"));
    expect(clientPageSrc("/app")).toBe(`/assets/pages/${clientPageSlug("/app")}.js`);
  });
});

describe("clientRouteTable", () => {
  it("carries render, effective navigation, layout and chunk source", () => {
    const table = clientRouteTable({
      clientNavigation: true,
      declarations: {
        "/": { render: "static" },
        "/app": { navigation: "document", render: "client" },
        "/live": { render: "server" },
      },
      pages: [
        { layout: "/", pattern: "/" },
        { layout: "/app", pattern: "/app" },
        { layout: "/", pattern: "/live" },
      ],
    });
    expect(table).toEqual([
      { layout: "/", navigation: "client", pattern: "/", render: "static" },
      {
        layout: "/app",
        navigation: "document",
        pattern: "/app",
        render: "client",
        src: clientPageSrc("/app"),
      },
      { layout: "/", navigation: "client", pattern: "/live", render: "server" },
    ]);
  });

  it("rejects a page without a declaration summary", () => {
    expect(() =>
      clientRouteTable({
        clientNavigation: undefined,
        declarations: {},
        pages: [{ layout: "/", pattern: "/missing" }],
      }),
    ).toThrow("missing page declaration for /missing");
  });
});

describe("matchClientRoute", () => {
  it("prefers static segments over params and params over rest segments", () => {
    expect(
      matchClientRoute(routes, "/app/items/new", { i18n: undefined, lang: "en" })?.route.pattern,
    ).toBe("/app/items/new");
    const item = matchClientRoute(routes, "/app/items/42", { i18n: undefined, lang: "en" });
    expect(item?.route.pattern).toBe("/app/items/[id]");
    expect(item?.params).toEqual({ id: "42" });
    expect(item?.locale).toBe("en");
    expect(
      matchClientRoute(routes, "/app/other/deep", { i18n: undefined, lang: "en" })?.params,
    ).toEqual({
      rest: "other/deep",
    });
    expect(matchClientRoute(routes, "/missing", { i18n: undefined, lang: "en" })).toBeNull();
    expect(matchClientRoute(routes, "/", { i18n: undefined, lang: "ja" })?.locale).toBe("ja");
  });

  it("splits locale prefixes the way the server runtime does", () => {
    const i18n = { defaultLocale: "en", locales: ["en", "ja"], prefixDefaultLocale: false };
    expect(matchClientRoute(routes, "/ja/app/items/42", { i18n, lang: "en" })?.locale).toBe("ja");
    expect(matchClientRoute(routes, "/ja/app/items/42", { i18n, lang: "en" })?.pathname).toBe(
      "/app/items/42",
    );
    expect(matchClientRoute(routes, "/app/items/42", { i18n, lang: "en" })?.locale).toBe("en");
    expect(matchClientRoute(routes, "/en/app/items/42", { i18n, lang: "en" })).toBeNull();
    expect(matchClientRoute(routes, "/JA/app/items/42", { i18n, lang: "en" })).toBeNull();
    expect(matchClientRoute(routes, "/ja", { i18n, lang: "en" })?.route.pattern).toBe("/");
    const prefixed = { defaultLocale: "en", locales: ["en", "ja"], prefixDefaultLocale: true };
    expect(matchClientRoute(routes, "/en/about", { i18n: prefixed, lang: "en" })?.locale).toBe(
      "en",
    );
    expect(matchClientRoute(routes, "/about", { i18n: prefixed, lang: "en" })).toBeNull();
    expect(splitClientLocale("/", "en", prefixed)).toBeNull();
    expect(splitClientLocale("//ja//app//x/", "en", i18n)).toEqual({
      locale: "ja",
      path: "/app/x",
    });
    expect(splitClientLocale("/ja/", "en", i18n)).toEqual({ locale: "ja", path: "/" });
    expect(splitClientLocale("/ja//", "en", i18n)).toEqual({ locale: "ja", path: "/" });
    expect(splitClientLocale("/ja/app/", "en", i18n)).toEqual({ locale: "ja", path: "/app" });
    expect(splitClientLocale("", "en", i18n)).toEqual({ locale: "en", path: "" });
    expect(splitClientLocale("", "en", prefixed)).toBeNull();
  });

  it("matches the same table repeatedly with the same result", () => {
    for (let i = 0; i < 3; i += 1) {
      expect(
        matchClientRoute(routes, "/app/items/42", { i18n: undefined, lang: "en" })?.params,
      ).toEqual({ id: "42" });
    }
  });
});

describe("spa scope", () => {
  it("requires spa navigation, the same locale and the same layout chain", () => {
    const a = matchClientRoute(routes, "/app/items/42", { i18n: undefined, lang: "en" });
    const b = matchClientRoute(routes, "/app/items/new", { i18n: undefined, lang: "en" });
    const home = matchClientRoute(routes, "/", { i18n: undefined, lang: "en" });
    expect(isSpaRoute(a)).toBe(true);
    expect(isSpaRoute(home)).toBe(false);
    expect(isSpaRoute(null)).toBe(false);
    if (a === null || b === null || home === null) {
      throw new TypeError("expected route matches");
    }
    expect(sameSpaScope(a, b)).toBe(true);
    expect(sameSpaScope(a, home)).toBe(false);
    const otherLayout = { ...b, route: { ...b.route, layout: "/other" } };
    expect(sameSpaScope(a, otherLayout)).toBe(false);
    const otherLocale = { ...b, locale: "ja" };
    expect(sameSpaScope(a, otherLocale)).toBe(false);
  });
});

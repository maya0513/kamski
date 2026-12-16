// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import { sanitizeDocument, syncAlternateLinks } from "../src/client/navigation-dom.ts";

const i18n = { defaultLocale: "en", locales: ["en", "ja"], prefixDefaultLocale: false };

function setupLinks(): void {
  document.head.innerHTML = [
    "<title>Shell</title>",
    '<link rel="alternate" hreflang="en" href="https://example.com/app/items">',
    '<link rel="alternate" hreflang="ja" href="https://example.com/ja/app/items">',
    '<link rel="alternate" hreflang="x-default" href="https://example.com/app/items">',
    '<link rel="alternate" hreflang="fr" href="https://example.com/fr/app/items">',
  ].join("");
  document.body.innerHTML = [
    '<a hreflang="ja" href="/ja/app/items">Japanese</a>',
    '<a hreflang="en" href="/app/items">English</a>',
    '<a hreflang="fr" href="/fr/app/items">French</a>',
    '<a hreflang="ja" href="https://other.example/ja/app/items">External</a>',
    '<a hreflang="ja" href="/ja/guide">Guide</a>',
    '<a hreflang="en" href="/en/app/items">Prefixed default</a>',
  ].join("");
  globalThis.history.pushState(null, "", "/app/items");
}

describe("syncAlternateLinks", () => {
  it("rewrites alternates and language-switcher links to the target page", () => {
    setupLinks();
    syncAlternateLinks("/app/items", "/app/items/7?tab=info#top", i18n);
    const alternates = [...document.head.querySelectorAll("link[hreflang]")].map((link) =>
      link.getAttribute("href"),
    );
    expect(alternates).toEqual([
      "https://example.com/app/items/7",
      "https://example.com/ja/app/items/7",
      "https://example.com/app/items/7",
      "https://example.com/fr/app/items",
    ]);
    const anchors = [...document.body.querySelectorAll("a")].map((anchor) =>
      anchor.getAttribute("href"),
    );
    expect(anchors).toEqual([
      "/ja/app/items/7?tab=info#top",
      "/app/items/7?tab=info#top",
      "/fr/app/items",
      "https://other.example/ja/app/items",
      "/ja/guide",
      "/en/app/items",
    ]);
  });

  it("localizes the root path and a prefixed default locale", () => {
    setupLinks();
    syncAlternateLinks("/app/items", "/", i18n);
    expect(document.querySelector('a[hreflang="ja"]')?.getAttribute("href")).toBe("/ja");
    expect(document.querySelector('a[hreflang="en"]')?.getAttribute("href")).toBe("/");
    setupLinks();
    syncAlternateLinks("/app/items", "/en/app/items/7", {
      defaultLocale: "en",
      locales: ["en", "ja"],
      prefixDefaultLocale: true,
    });
    expect(document.querySelector('a[hreflang="en"]')?.getAttribute("href")).toBe("/app/items");
    expect(document.head.querySelector('link[hreflang="en"]')?.getAttribute("href")).toBe(
      "https://example.com/en/app/items/7",
    );
    expect(document.querySelector('a[hreflang="ja"]')?.getAttribute("href")).toBe(
      "/ja/app/items/7",
    );
  });

  it("reuses the switcher anchors found by the previous transition", () => {
    setupLinks();
    syncAlternateLinks("/app/items", "/app/items/7", i18n);
    const added = document.createElement("a");
    added.setAttribute("hreflang", "ja");
    added.setAttribute("href", "/ja/app/items/7");
    document.body.append(added);
    syncAlternateLinks("/app/items/7", "/app/items/8", i18n);
    expect(document.querySelector('a[hreflang="ja"]')?.getAttribute("href")).toBe(
      "/ja/app/items/8",
    );
    expect(added.getAttribute("href")).toBe("/ja/app/items/7");
    added.setAttribute("href", "/ja/app/items/8");
    document.querySelector('a[hreflang="en"]')?.remove();
    syncAlternateLinks("/app/items/8", "/app/items/9", i18n);
    expect(added.getAttribute("href")).toBe("/ja/app/items/9");
  });

  it("rescans head alternate links on each transition", () => {
    setupLinks();
    syncAlternateLinks("/app/items", "/app/items/7", i18n);
    const replaced = document.head.querySelector('link[hreflang="ja"]');
    document.head.innerHTML =
      '<link rel="alternate" hreflang="en" href="https://example.com/app/items/7">' +
      '<link rel="alternate" hreflang="ja" href="https://example.com/ja/app/items/7">';
    const [en, ja] = document.head.querySelectorAll("link[hreflang]");
    syncAlternateLinks("/app/items/7", "/app/items/8", i18n);
    expect(en?.getAttribute("href")).toBe("https://example.com/app/items/8");
    expect(ja?.getAttribute("href")).toBe("https://example.com/ja/app/items/8");
    expect(replaced?.getAttribute("href")).toBe("https://example.com/ja/app/items/7");
  });

  it("rescans when the path sequence breaks or no switcher was found", () => {
    setupLinks();
    syncAlternateLinks("/app/items", "/app/items/7", i18n);
    const added = document.createElement("a");
    added.setAttribute("hreflang", "ja");
    added.setAttribute("href", "/ja/guide");
    document.body.append(added);
    syncAlternateLinks("/guide", "/app/items/8", i18n);
    expect(added.getAttribute("href")).toBe("/ja/app/items/8");
    document.body.innerHTML = "";
    syncAlternateLinks("/app/items/8", "/app/items/9", i18n);
    const late = document.createElement("a");
    late.setAttribute("hreflang", "ja");
    late.setAttribute("href", "/ja/app/items/9");
    document.body.append(late);
    syncAlternateLinks("/app/items/9", "/app/items/10", i18n);
    expect(late.getAttribute("href")).toBe("/ja/app/items/10");
  });

  it("writes an href only when it changes", () => {
    setupLinks();
    syncAlternateLinks("/app/items", "/app/items/7", i18n);
    const anchor = document.querySelector<HTMLAnchorElement>('a[hreflang="ja"]');
    const link = document.head.querySelector<HTMLLinkElement>('link[hreflang="ja"]');
    if (anchor === null || link === null) {
      throw new Error("alternate links missing");
    }
    let anchorWrites = 0;
    let linkWrites = 0;
    let anchorValue = anchor.href;
    let linkValue = link.href;
    Object.defineProperty(anchor, "href", {
      get: () => anchorValue,
      set: (value: string) => {
        anchorWrites += 1;
        anchorValue = value;
        anchor.setAttribute("href", value);
      },
    });
    Object.defineProperty(link, "href", {
      get: () => linkValue,
      set: (value: string) => {
        linkWrites += 1;
        linkValue = value;
        link.setAttribute("href", value);
      },
    });
    syncAlternateLinks("/app/items/7", "/app/items/7", i18n);
    expect(anchorWrites).toBe(0);
    expect(linkWrites).toBe(0);
  });

  it("leaves links alone without i18n, a previous page, or a localizable target", () => {
    setupLinks();
    syncAlternateLinks("/app/items", "/app/items/7", undefined);
    expect(document.querySelector('a[hreflang="ja"]')?.getAttribute("href")).toBe("/ja/app/items");
    syncAlternateLinks(undefined, "/app/items/7", i18n);
    expect(document.querySelector('a[hreflang="ja"]')?.getAttribute("href")).toBe("/ja/app/items");
    expect(document.head.querySelector('link[hreflang="ja"]')?.getAttribute("href")).toBe(
      "https://example.com/ja/app/items/7",
    );
    setupLinks();
    syncAlternateLinks("/app/items", "/app/items/7", {
      defaultLocale: "en",
      locales: ["en", "ja"],
      prefixDefaultLocale: true,
    });
    expect(document.querySelector('a[hreflang="ja"]')?.getAttribute("href")).toBe("/ja/app/items");
  });
});

describe("sanitizeDocument", () => {
  it("removes script sources, embedded frames, handlers, and unsafe URLs", () => {
    const doc = document.implementation.createHTMLDocument("t");
    doc.head.innerHTML = '<base href="/x/">';
    doc.body.innerHTML = [
      '<script src="/x.js"></script><script>inline()</script>',
      '<iframe src="/f"></iframe><object data="/o"></object><embed src="/e">',
      '<p onclick="evil()" srcdoc="x">y</p>',
      '<a href="javascript:evil()">a</a>',
      '<a href="  JaVaScRiPt:evil()">b</a>',
      '<a href="\u00A0javascript:evil()">c</a>',
      '<form action="data:text/html,evil"><button formaction="data:text/html,evil">go</button></form>',
      '<a href="java\tscript:evil()">d</a>',
      '<a href="java\nscript:evil()">e</a>',
      '<a href="vbscript:evil()">f</a>',
      '<svg><a xlink:href="javascript:evil()"><text>g</text></a></svg>',
      '<meta http-equiv="refresh" content="0;url=https://example.com">',
      '<a href="/safe" ping="https://example.com/ping">safe</a><a href="   ">spaces</a><a href="\u00E9clair">unicode</a><img src="/i.png" alt="">',
    ].join("");
    sanitizeDocument(doc);
    expect(doc.querySelector("base")).toBeNull();
    expect(doc.querySelector("script[src]")).toBeNull();
    expect(doc.querySelector("iframe")).toBeNull();
    expect(doc.querySelector("object")).toBeNull();
    expect(doc.querySelector("embed")).toBeNull();
    expect(doc.body.innerHTML).not.toContain("onclick");
    expect(doc.body.innerHTML).not.toContain("srcdoc");
    const hrefs = [...doc.querySelectorAll("a")].map((anchor) => anchor.getAttribute("href"));
    expect(hrefs).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "/safe",
      "   ",
      "\u00E9clair",
    ]);
    expect(doc.querySelector("meta")).toBeNull();
    expect(doc.body.innerHTML).not.toContain("ping=");
    expect(doc.querySelector("form")?.getAttribute("action")).toBeNull();
    expect(doc.querySelector("button")?.getAttribute("formaction")).toBeNull();
    expect(doc.querySelector("img")?.getAttribute("src")).toBe("/i.png");
    const svgDoc = document.implementation.createHTMLDocument("t");
    svgDoc.body.innerHTML = '<svg><script src="/s.js"></script></svg>';
    sanitizeDocument(svgDoc);
    expect(svgDoc.querySelector("script")).toBeNull();
  });

  it("removes unsafe URLs across attributes and Unicode leading whitespace", () => {
    const doc = document.implementation.createHTMLDocument("t");
    doc.body.innerHTML = [
      '<a id="href-data" href="data:text/html,evil">a</a>',
      '<img id="src-javascript" src="javascript:evil()" alt="">',
      '<form id="action-javascript" action="javascript:evil()"></form>',
      '<a id="em-space" href="\u2003javascript:evil()">b</a>',
      '<a id="bom" href="\uFEFFjavascript:evil()">c</a>',
    ].join("");
    sanitizeDocument(doc);
    expect(doc.querySelector("#href-data")?.getAttribute("href")).toBeNull();
    expect(doc.querySelector("#src-javascript")?.getAttribute("src")).toBeNull();
    expect(doc.querySelector("#action-javascript")?.getAttribute("action")).toBeNull();
    expect(doc.querySelector("#em-space")?.getAttribute("href")).toBeNull();
    expect(doc.querySelector("#bom")?.getAttribute("href")).toBeNull();
  });
});

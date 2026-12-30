import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vite-plus/test";
import { localizedMarkdownRoute, markdownRoute } from "./render/markdown.ts";
import { isNotFoundResult, type LoadContext, type LoadFunction } from "./routing/load.ts";

const englishSource = {
  file: "about.en.md",
  locale: "en",
  source: "---\ntrust: author\ntitle: About\nmeta:\n  description: English\n---\n# About\n",
};
const sources = [
  {
    file: "about.en.md",
    locale: "en",
    source: "---\ntrust: author\ntitle: About\nmeta:\n  description: English\n---\n# About\n",
  },
  {
    file: "about.ja.md",
    locale: "ja",
    source: "---\ntrust: author\ntitle: 概要\nmeta:\n  description: 日本語\n---\n# 概要\n",
  },
];

describe("localizedMarkdownRoute", () => {
  it("renders the locale file with its title and meta", async () => {
    const mod = localizedMarkdownRoute(sources, {
      defaultLocale: "en",
      missingContent: "notFound",
    });
    expect(mod.render).toBe("static");
    expect(Object.hasOwn(mod, "prefetch")).toBe(false);
    expect(renderToString(h(mod.default, { locale: "ja" }))).toContain("概要");
    expect(renderToString(h(mod.default, { locale: "en" }))).toContain("About");
    const title = mod.title as (props: Record<string, unknown>) => string;
    expect(title({ locale: "ja" })).toBe("概要");
    const meta = mod.meta as (props: Record<string, unknown>) => unknown;
    expect(meta({ locale: "ja" })).toEqual({ description: "日本語" });
    expect(await (mod.load as LoadFunction | undefined)?.({ locale: "ja" } as LoadContext)).toEqual(
      {},
    );
  });

  it("answers notFound for a missing locale under the notFound policy", async () => {
    const mod = localizedMarkdownRoute([englishSource], {
      defaultLocale: "en",
      missingContent: "notFound",
    });
    const result = await (mod.load as LoadFunction | undefined)?.({ locale: "ja" } as LoadContext);
    expect(isNotFoundResult(result)).toBe(true);
  });

  it("falls back to the default locale under the fallback policy", async () => {
    const mod = localizedMarkdownRoute([englishSource], {
      defaultLocale: "en",
      missingContent: "fallback",
    });
    expect(await (mod.load as LoadFunction | undefined)?.({ locale: "ja" } as LoadContext)).toEqual(
      {},
    );
    expect(renderToString(h(mod.default, { locale: "ja" }))).toContain("About");
  });

  it("keeps server rendering when every locale declares it", () => {
    const mod = localizedMarkdownRoute(
      [
        { file: "a.en.md", locale: "en", source: "---\ntrust: author\nrender: server\n---\n# A\n" },
        { file: "a.ja.md", locale: "ja", source: "---\ntrust: author\nrender: server\n---\n# A\n" },
      ],
      { defaultLocale: "en", missingContent: "notFound" },
    );
    expect(mod.render).toBe("server");
  });
});

describe("markdownRoute frontmatter declarations", () => {
  it("honors navigation frontmatter and rejects browser rendering", () => {
    const mod = markdownRoute("---\ntrust: author\nnavigation: swap\n---\n# Body\n");
    expect(mod.navigation).toBe("swap");
    expect(() => markdownRoute("---\ntrust: author\nnavigation: client\n---\n# Body\n")).toThrow(
      'frontmatter: navigation "client" is no longer supported: declare navigation "swap" instead',
    );
    expect(() => markdownRoute("---\ntrust: author\nrender: client\n---\n# Body\n")).toThrow(
      'render "client" is not available for markdown pages',
    );
    expect(() => markdownRoute("---\ntrust: author\nnavigation: spa\n---\n# Body\n")).toThrow(
      'navigation must be "document" or "swap"',
    );
    expect(() => markdownRoute("---\ntrust: author\nnavigation: yes\n---\n# Body\n")).toThrow(
      'navigation must be "document" or "swap"',
    );
  });

  it("honors prefetch frontmatter beside swap and rejects it alone", () => {
    const declared =
      "---\ntrust: author\nnavigation: swap\nprefetch:\n  on: intent\n  freshFor: 30s\n---\n# Body\n";
    expect(markdownRoute(declared).prefetch).toEqual({ freshFor: "30s", on: "intent" });
    expect(() =>
      markdownRoute("---\ntrust: author\nnavigation: swap\nprefetch: yes\n---\n# Body\n"),
    ).toThrow('page frontmatter must declare prefetch as { on: "intent", freshFor: "30s" }');
    expect(() =>
      markdownRoute("---\ntrust: author\nprefetch:\n  on: intent\n  freshFor: 30s\n---\n# B\n"),
    ).toThrow("prefetch on a markdown page requires navigation: swap");
    const localized = localizedMarkdownRoute(
      [
        { file: "a.en.md", locale: "en", source: declared },
        { file: "a.ja.md", locale: "ja", source: declared },
      ],
      { defaultLocale: "en", missingContent: "notFound" },
    );
    expect(localized.prefetch).toEqual({ freshFor: "30s", on: "intent" });
    expect(() =>
      localizedMarkdownRoute(
        [
          { file: "a.en.md", locale: "en", source: declared },
          {
            file: "a.ja.md",
            locale: "ja",
            source: "---\ntrust: author\nnavigation: swap\n---\n# A\n",
          },
        ],
        { defaultLocale: "en", missingContent: "notFound" },
      ),
    ).toThrow("different prefetch values per locale");
    expect(() =>
      localizedMarkdownRoute(
        [
          { file: "a.en.md", locale: "en", source: declared },
          {
            file: "a.ja.md",
            locale: "ja",
            source:
              "---\ntrust: author\nnavigation: swap\nprefetch:\n  on: intent\n  freshFor: 60s\n---\n# A\n",
          },
        ],
        { defaultLocale: "en", missingContent: "notFound" },
      ),
    ).toThrow("different prefetch values per locale");
  });

  it("keeps navigation when every locale declares it and rejects differences", () => {
    const mod = localizedMarkdownRoute(
      [
        {
          file: "a.en.md",
          locale: "en",
          source: "---\ntrust: author\nnavigation: swap\n---\n# A\n",
        },
        {
          file: "a.ja.md",
          locale: "ja",
          source: "---\ntrust: author\nnavigation: swap\n---\n# A\n",
        },
      ],
      { defaultLocale: "en", missingContent: "notFound" },
    );
    expect(mod.navigation).toBe("swap");
    expect(() =>
      localizedMarkdownRoute(
        [
          {
            file: "a.en.md",
            locale: "en",
            source: "---\ntrust: author\nnavigation: swap\n---\n# A\n",
          },
          { file: "a.ja.md", locale: "ja", source: "---\ntrust: author\n---\n# A\n" },
        ],
        { defaultLocale: "en", missingContent: "notFound" },
      ),
    ).toThrow("different navigation values per locale");
  });

  it("rejects different render values per locale", () => {
    expect(() =>
      localizedMarkdownRoute(
        [
          {
            file: "a.en.md",
            locale: "en",
            source: "---\ntrust: author\nrender: server\n---\n# A\n",
          },
          { file: "a.ja.md", locale: "ja", source: "---\ntrust: author\n---\n# A\n" },
        ],
        { defaultLocale: "en", missingContent: "notFound" },
      ),
    ).toThrow("different render values per locale");
  });

  it("answers title and meta from the fallback and empty for a locale without them", () => {
    const mod = localizedMarkdownRoute(
      [
        englishSource,
        { file: "about.ja.md", locale: "ja", source: "---\ntrust: author\n---\n# 概要\n" },
      ],
      { defaultLocale: "en", missingContent: "notFound" },
    );
    const title = mod.title as (props: Record<string, unknown>) => string;
    expect(title({ locale: "fr" })).toBe("About");
    expect(title({})).toBe("About");
    expect(renderToString(h(mod.default, {}))).toContain("About");
    expect(title({ locale: "ja" })).toBe("");
    const meta = mod.meta as (props: Record<string, unknown>) => unknown;
    expect(meta({ locale: "fr" })).toEqual({ description: "English" });
    expect(meta({ locale: "ja" })).toBeUndefined();
  });

  it("rejects an empty locale file list", () => {
    expect(() =>
      localizedMarkdownRoute([], { defaultLocale: "en", missingContent: "notFound" }),
    ).toThrow("declares no locale files");
  });

  it("keeps title and meta unset when no locale declares them", () => {
    const mod = localizedMarkdownRoute(
      [{ file: "a.ja.md", locale: "ja", source: "---\ntrust: author\n---\n# A\n" }],
      {
        defaultLocale: "en",
        missingContent: "notFound",
      },
    );
    expect(mod.title).toBeUndefined();
    expect(mod.meta).toBeUndefined();
    expect(renderToString(h(mod.default, { locale: "en" }))).toContain("A");
  });
});

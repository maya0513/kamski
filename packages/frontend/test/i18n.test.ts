import { Component, type ComponentChildren } from "preact";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import { layoutElement } from "../src/render/slot.ts";
import { streamDocumentResponse } from "../src/render/stream-document.ts";
import type { LayoutProps } from "../src/routing/manifest.ts";
import {
  alternatesForPath,
  alternateHrefs,
  canonicalLocaleTag,
  localePrefix,
  localizePath,
  splitLocalePath,
  validateI18nConfig,
  type ResolvedI18nConfig,
} from "../src/i18n/config.ts";
import {
  createFormatters,
  formatCurrency,
  formatDate,
  formatList,
  formatNumber,
  formatPercent,
  formatRelativeTime,
} from "../src/i18n/format.ts";

const base: ResolvedI18nConfig = validateI18nConfig(
  {
    locales: ["en", "ja"],
  },
  "en",
);

describe("validateI18nConfig", () => {
  it("fills the defaults", () => {
    expect(base).toEqual({
      defaultLocale: "en",
      locales: ["en", "ja"],
      messageFormat: "simple",
      messagesDir: "messages",
      missingContent: "notFound",
      missingTranslation: "error",
      prefixDefaultLocale: false,
    });
  });

  it("accepts region tags and canonicalizes case", () => {
    const config = validateI18nConfig(
      {
        locales: ["ja-JP", "en-US", "zh-Hant-TW"],
        messageFormat: "icu",
        messagesDir: "./i18n/messages/",
        missingContent: "fallback",
        missingTranslation: "fallback",
        prefixDefaultLocale: true,
      },
      "JA-jp",
    );
    expect(config.defaultLocale).toBe("ja-JP");
    expect(config.locales).toEqual(["ja-JP", "en-US", "zh-Hant-TW"]);
    expect(config.messagesDir).toBe("i18n/messages");
    expect(config.messageFormat).toBe("icu");
  });

  it("rejects invalid declarations", () => {
    expect(() => validateI18nConfig(null, "en")).toThrow("i18n must be an object");
    expect(() => validateI18nConfig({ locales: ["en"], extra: 1 }, "en")).toThrow(
      "unknown key: i18n.extra",
    );
    expect(() => validateI18nConfig({ locales: [] }, "en")).toThrow(
      "i18n.locales must be a non-empty array",
    );
    expect(() => validateI18nConfig({ locales: "en" }, "en")).toThrow(
      "i18n.locales must be a non-empty array",
    );
    expect(() => validateI18nConfig({ locales: ["en_US"] }, "en")).toThrow("BCP 47");
    expect(() => validateI18nConfig({ locales: ["und"] }, "und")).toThrow("BCP 47");
    expect(() => validateI18nConfig({ locales: ["en", "EN"] }, "en")).toThrow("duplicate");
    expect(() => validateI18nConfig({ locales: ["en"] }, "ja")).toThrow(
      "must be one of i18n.locales",
    );
    expect(() => validateI18nConfig({ locales: ["en"], prefixDefaultLocale: "yes" }, "en")).toThrow(
      "prefixDefaultLocale must be a boolean",
    );
    expect(() => validateI18nConfig({ locales: ["en"], missingTranslation: "warn" }, "en")).toThrow(
      "i18n.missingTranslation must be one of",
    );
    expect(() => validateI18nConfig({ locales: ["en"], messageFormat: "gettext" }, "en")).toThrow(
      "i18n.messageFormat must be one of",
    );
    expect(() => validateI18nConfig({ locales: ["en"], missingContent: "skip" }, "en")).toThrow(
      "i18n.missingContent must be one of",
    );
  });

  it("rejects invalid messagesDir values", () => {
    const locales = ["en"];
    const withDir = (messagesDir: unknown) => () =>
      validateI18nConfig({ locales, messagesDir }, "en");
    expect(withDir("")).toThrow("messagesDir must be a non-empty string");
    expect(withDir(3)).toThrow("messagesDir must be a non-empty string");
    expect(withDir("/abs")).toThrow("must be a relative path");
    expect(withDir(String.raw`a\b`)).toThrow("must be a relative path");
    expect(withDir("C:/x")).toThrow("must be a relative path");
    expect(withDir("../x")).toThrow('must not contain ".."');
    expect(withDir("./")).toThrow("must not be empty");
    expect(withDir(".kamski/messages")).toThrow("must not be inside .kamski");
    expect(withDir("node_modules/messages")).toThrow("must not be inside node_modules");
    expect(withDir(".git/messages")).toThrow("must not be inside .git");
  });

  it("canonicalLocaleTag accepts plain and region tags only", () => {
    expect(canonicalLocaleTag("ja")).toBe("ja");
    expect(canonicalLocaleTag("ja-JP")).toBe("ja-JP");
    expect(canonicalLocaleTag("de-CH-1901")).toBe("de-CH-1901");
    expect(canonicalLocaleTag("en-u-nu-latn")).toBeNull();
    expect(canonicalLocaleTag("x-private")).toBeNull();
    expect(canonicalLocaleTag("")).toBeNull();
    expect(canonicalLocaleTag(7)).toBeNull();
    expect(canonicalLocaleTag("not a tag")).toBeNull();
  });
});

describe("config integration", () => {
  it("takes the default locale from lang", () => {
    const config = resolveConfig({ i18n: { locales: ["ja", "en"] }, lang: "ja" });
    expect(config.lang).toBe("ja");
    expect(config.i18n?.defaultLocale).toBe("ja");
    expect(config.i18n?.locales).toEqual(["ja", "en"]);
  });

  it("canonicalizes lang and requires it among the locales", () => {
    expect(resolveConfig({ i18n: { locales: ["ja-JP"] }, lang: "ja-jp" }).lang).toBe("ja-JP");
    expect(() => resolveConfig({ i18n: { locales: ["ja"] }, lang: "en" })).toThrow(
      "lang en is the default locale and must be one of i18n.locales",
    );
    expect(
      resolveConfig({ i18n: { defaultLocale: "ja", locales: ["ja"] } as never, lang: "ja" }).lang,
    ).toBe("ja");
    expect(() =>
      resolveConfig({ i18n: { defaultLocale: "en", locales: ["ja", "en"] } as never, lang: "ja" }),
    ).toThrow("i18n.defaultLocale must match lang");
  });

  it("rejects a messagesDir overlapping another directory", () => {
    expect(() =>
      resolveConfig({
        i18n: { locales: ["en"], messagesDir: "routes/messages" },
      }),
    ).toThrow("must not overlap");
    expect(() => resolveConfig({ i18n: { locales: ["en"], messagesDir: "routes" } })).toThrow(
      "must not overlap",
    );
  });

  it("validates lang as a BCP 47 tag without i18n", () => {
    expect(resolveConfig({ lang: "JA-jp" }).lang).toBe("ja-JP");
    expect(() => resolveConfig({ lang: "en_US" })).toThrow("lang must be a BCP 47");
  });
});

describe("locale paths", () => {
  it("keeps the default locale unprefixed by default", () => {
    expect(localePrefix("en", base)).toBe("");
    expect(localePrefix("ja", base)).toBe("/ja");
    expect(localizePath("/", "en", base)).toBe("/");
    expect(localizePath("/", "ja", base)).toBe("/ja");
    expect(localizePath("/articles", "en", base)).toBe("/articles");
    expect(localizePath("/articles", "ja", base)).toBe("/ja/articles");
    expect(splitLocalePath("/", base)).toEqual({ locale: "en", path: "/" });
    expect(splitLocalePath("/articles", base)).toEqual({ locale: "en", path: "/articles" });
    expect(splitLocalePath("/ja", base)).toEqual({ locale: "ja", path: "/" });
    expect(splitLocalePath("/ja/articles", base)).toEqual({ locale: "ja", path: "/articles" });
    expect(splitLocalePath("/en/articles", base)).toBeNull();
    expect(splitLocalePath("/JA/articles", base)).toBeNull();
  });

  it("prefixes every locale when declared", () => {
    const prefixed = validateI18nConfig(
      {
        locales: ["en", "ja-JP"],
        prefixDefaultLocale: true,
      },
      "en",
    );
    expect(localizePath("/", "en", prefixed)).toBe("/en");
    expect(localizePath("/articles", "ja-JP", prefixed)).toBe("/ja-JP/articles");
    expect(splitLocalePath("/en", prefixed)).toEqual({ locale: "en", path: "/" });
    expect(splitLocalePath("/articles", prefixed)).toBeNull();
    expect(splitLocalePath("/", prefixed)).toBeNull();
  });

  it("rejects unknown locales and non-absolute paths", () => {
    expect(() => localizePath("/articles", "fr", base)).toThrow("unknown locale");
    expect(() => localizePath("articles", "ja", base)).toThrow("absolute path");
    expect(() => localizePath("//example.com", "ja", base)).toThrow("absolute path");
    expect(() => localizePath(String.raw`/a\b`, "ja", base)).toThrow("absolute path");
  });

  it("builds alternates for every available locale", () => {
    expect(alternatesForPath("/articles", base)).toEqual([
      { locale: "en", path: "/articles" },
      { locale: "ja", path: "/ja/articles" },
    ]);
    expect(alternatesForPath("/articles", base, ["ja"])).toEqual([
      { locale: "ja", path: "/ja/articles" },
    ]);
    expect(alternateHrefs(undefined, "https://example.com", "en")).toEqual({
      alternates: undefined,
      defaultAlternateHref: undefined,
    });
    expect(alternateHrefs([], undefined, "en")).toEqual({
      alternates: undefined,
      defaultAlternateHref: undefined,
    });
    expect(alternateHrefs(alternatesForPath("/a", base), "https://example.com", "en")).toEqual({
      alternates: [
        { href: "https://example.com/a", locale: "en" },
        { href: "https://example.com/ja/a", locale: "ja" },
      ],
      defaultAlternateHref: "https://example.com/a",
    });
    expect(alternateHrefs(alternatesForPath("/a", base, ["ja"]), undefined, "en")).toEqual({
      alternates: [{ href: "/ja/a", locale: "ja" }],
      defaultAlternateHref: undefined,
    });
  });
});

describe("Intl formatters", () => {
  const date = new Date("2026-01-02T03:04:05Z");
  it("formats dates, numbers, and currencies per locale", () => {
    expect(formatDate("en-US", date, { dateStyle: "medium", timeZone: "UTC" })).toBe("Jan 2, 2026");
    expect(formatDate("ja-JP", date.getTime(), { dateStyle: "medium", timeZone: "UTC" })).toContain(
      "2026",
    );
    expect(formatNumber("en-US", 1234.5)).toBe("1,234.5");
    expect(formatNumber("de-DE", 1234.5)).toBe("1.234,5");
    expect(formatCurrency("en-US", 12, { currency: "USD" })).toBe("$12.00");
    expect(formatCurrency("ja-JP", 1200, { currency: "JPY" })).toContain("1,200");
    expect(formatPercent("en-US", 0.25)).toBe("25%");
    expect(formatRelativeTime("en", -1, { numeric: "auto", unit: "day" })).toBe("yesterday");
    expect(formatList("en", ["a", "b"])).toBe("a and b");
  });

  it("binds formatters to one locale", () => {
    const fmt = createFormatters("en-US");
    expect(fmt.date(date, { dateStyle: "medium", timeZone: "UTC" })).toBe("Jan 2, 2026");
    expect(fmt.number(1234.5)).toBe("1,234.5");
    expect(fmt.currency(12, "USD")).toBe("$12.00");
    expect(fmt.percent(0.5)).toBe("50%");
    expect(fmt.relativeTime(1, "day", { numeric: "auto" })).toBe("tomorrow");
    expect(fmt.list(["a", "b", "c"])).toBe("a, b, and c");
  });
});

describe("canonicalLocaleTag", () => {
  it("rejects shape-valid tags Intl.Locale refuses", () => {
    expect(canonicalLocaleTag("de-1901-1901")).toBeNull();
    expect(canonicalLocaleTag("ja-JP")).toBe("ja-JP");
  });
});

describe("streamDocumentResponse alternates", () => {
  it("writes hreflang links into the streamed head", async () => {
    const response = await streamDocumentResponse(
      { body: streamBody(), locale: "ja", meta: undefined, title: "題" },
      {
        alternates: [
          { href: "https://example.com/", locale: "en" },
          { href: "https://example.com/ja", locale: "ja" },
        ],
        defaultAlternateHref: "https://example.com/",
        lang: "ja",
        loaderSrc: "/assets/client.js",
        navigation: "document",
      },
    );
    const html = await response.text();
    expect(html).toContain('<html lang="ja">');
    expect(html).toContain('hreflang="ja" href="https://example.com/ja"');
    expect(html).toContain('hreflang="x-default" href="https://example.com/"');
  });
});

async function* streamBody(): AsyncGenerator<string, never[], undefined> {
  yield "<main>hi</main>";
  return [];
}

describe("layoutElement", () => {
  it("rejects class components", () => {
    class ClassLayout extends Component<LayoutProps<never>> {
      public override render(): ComponentChildren {
        return null;
      }
    }
    expect(() =>
      layoutElement(ClassLayout, { locale: "en", params: {}, pathname: "/", slots: {} }, null),
    ).toThrow("layout must be a component function");
  });
});

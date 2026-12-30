import { describe, expect, it, vi } from "vite-plus/test";
import { baseI18nConfig } from "./config.test-helpers.ts";
import {
  alternatesForPath,
  alternateHrefs,
  canonicalLocaleTag,
  localePrefix,
  localizePath,
  splitLocalePath,
  validateI18nConfig,
} from "./config.ts";
import {
  createFormatters,
  formatCurrency,
  formatDate,
  formatList,
  formatNumber,
  formatPercent,
  formatRelativeTime,
} from "./format.ts";

const base = baseI18nConfig;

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
      'unknown key "i18n.extra": known keys are defaultLocale',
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

  it("constructs one formatter for the same options in either key order", () => {
    let constructions = 0;
    const counting = new Proxy(Intl.NumberFormat, {
      construct(target, args) {
        constructions += 1;
        return Reflect.construct(target, args) as Intl.NumberFormat;
      },
    });
    vi.stubGlobal("Intl", { ...Intl, NumberFormat: counting });
    try {
      const first = formatNumber("en-US", 1.5, {
        maximumFractionDigits: 3,
        minimumFractionDigits: 3,
        minimumIntegerDigits: 3,
      });
      const second = formatNumber("en-US", 1.5, {
        minimumIntegerDigits: 3,
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      });
      expect(second).toBe(first);
      expect(constructions).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reuses formatters across option key order and mutation", () => {
    const options: Intl.NumberFormatOptions = {
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
    };
    expect(formatNumber("en-US", 1.5, options)).toBe("1.50");
    expect(formatNumber("en-US", 1.5, { minimumFractionDigits: 2, maximumFractionDigits: 2 })).toBe(
      "1.50",
    );
    options.maximumFractionDigits = 0;
    options.minimumFractionDigits = 0;
    expect(formatNumber("en-US", 1.5, options)).toBe("2");
    expect(formatNumber("en-US", 1.5, { maximumFractionDigits: undefined })).toBe("1.5");
  });

  it("does not cache invalid formatter declarations", () => {
    expect(() => formatNumber("en-US", 1, { currency: "US", style: "currency" })).toThrow();
    expect(() => formatNumber("en-US", 1, { currency: "US", style: "currency" })).toThrow();
    expect(formatNumber("en-US", 1)).toBe("1");
    expect(() => formatNumber("en-US", 1, { minimumFractionDigits: Number.NaN })).toThrow();
    expect(formatNumber("en-US", 1234, { useGrouping: false })).toBe("1234");
    expect(() =>
      formatNumber("en-US", 1, { style: {} } as unknown as Intl.NumberFormatOptions),
    ).toThrow();
  });

  it("bounds the formatter cache", () => {
    for (let digits = 0; digits <= 100; digits += 1) {
      formatNumber("en-US", 1.234, { maximumFractionDigits: digits });
      formatNumber("en-US", 1.234, { minimumFractionDigits: digits });
      formatNumber("de-DE", 1.234, { maximumFractionDigits: digits });
    }
    expect(formatNumber("en-US", 1234.5)).toBe("1,234.5");
  });
});

describe("canonicalLocaleTag", () => {
  it("rejects shape-valid tags Intl.Locale refuses", () => {
    expect(canonicalLocaleTag("de-1901-1901")).toBeNull();
    expect(canonicalLocaleTag("ja-JP")).toBe("ja-JP");
  });
});

describe("validateI18nConfig default locale declaration", () => {
  it("rejects a defaultLocale that differs from lang", () => {
    expect(() => validateI18nConfig({ defaultLocale: "ja", locales: ["en", "ja"] }, "en")).toThrow(
      "i18n.defaultLocale must match lang",
    );
    expect(
      validateI18nConfig({ defaultLocale: "en", locales: ["en", "ja"] }, "en").defaultLocale,
    ).toBe("en");
  });
});

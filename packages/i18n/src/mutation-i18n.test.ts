import { describe, expect, it } from "vite-plus/test";
import { canonicalLocaleTag, validateI18nConfig } from "./config.ts";
import { formatDate, formatList, formatRelativeTime } from "./format.ts";
import { formatIcuMessage, parseIcuMessage } from "./icu.ts";
import { checkDictionaries, createTranslator } from "./message.ts";

describe("locale tag shape", () => {
  it("accepts three-letter languages, numeric regions, and variants", () => {
    expect(canonicalLocaleTag("fil")).toBe("fil");
    expect(canonicalLocaleTag("es-419")).toBe("es-419");
    expect(canonicalLocaleTag("de-CH-1901")).toBe("de-CH-1901");
    expect(canonicalLocaleTag("en-abcdefgh")).toBe("en-abcdefgh");
    expect(canonicalLocaleTag("en-12a")).toBeNull();
    expect(canonicalLocaleTag("en-abcdefghi")).toBeNull();
    expect(canonicalLocaleTag("en--US")).toBeNull();
  });

  it("names the declaration in exact error messages", () => {
    expect(() => validateI18nConfig({ locales: [7] }, "en")).toThrow(
      'kamski config: i18n.locales entry must be a BCP 47 language tag such as "ja" or "ja-JP": 7',
    );
    expect(() => validateI18nConfig({ locales: ["en"] }, "not a tag")).toThrow(
      'kamski config: lang must be a BCP 47 language tag such as "ja" or "ja-JP": "not a tag"',
    );
    expect(() => validateI18nConfig({ defaultLocale: "not a tag", locales: ["en"] }, "en")).toThrow(
      "kamski config: i18n.defaultLocale must be a BCP 47 language tag",
    );
    expect(() => validateI18nConfig({ locales: ["en"], messagesDir: "/abs" }, "en")).toThrow(
      "kamski config: i18n.messagesDir must be a relative path",
    );
    expect(() => validateI18nConfig({ locales: ["en"], messageFormat: 3 }, "en")).toThrow(
      'kamski config: i18n.messageFormat must be one of "simple", "icu": 3',
    );
    expect(() => validateI18nConfig({ locales: ["en"], messageFormat: "gettext" }, "en")).toThrow(
      'kamski config: i18n.messageFormat must be one of "simple", "icu": "gettext"',
    );
    expect(() => validateI18nConfig({ locales: ["en", "ja"] }, "fr")).toThrow(
      "kamski config: lang fr is the default locale and must be one of i18n.locales: en, ja",
    );
    expect(() => validateI18nConfig({ extra: 1, locales: ["en"] }, "en")).toThrow(
      "known keys are defaultLocale, locales, prefixDefaultLocale, missingTranslation, messageFormat, missingContent, messagesDir",
    );
  });
});

describe("ICU styles and spacing", () => {
  const date = new Date("2026-01-02T03:04:05Z");

  it("honors every date and time style", () => {
    for (const style of ["short", "medium", "long", "full"] as const) {
      expect(formatIcuMessage("en-US", `{when, date, ${style}}`, { when: date })).toBe(
        new Intl.DateTimeFormat("en-US", { dateStyle: style }).format(date),
      );
      expect(formatIcuMessage("en-US", `{when, time, ${style}}`, { when: date })).toBe(
        new Intl.DateTimeFormat("en-US", { timeStyle: style }).format(date),
      );
    }
    expect(formatIcuMessage("en-US", "{when, date}", { when: date })).toBe(
      new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(date),
    );
    expect(formatIcuMessage("en-US", "{when, time}", { when: date })).toBe(
      new Intl.DateTimeFormat("en-US", { timeStyle: "medium" }).format(date),
    );
  });

  it("allows spaces around argument parts", () => {
    expect(formatIcuMessage("en", "{ name }", { name: "Maya" })).toBe("Maya");
    expect(formatIcuMessage("en-US", "{ count , number }", { count: 1234 })).toBe("1,234");
    expect(formatIcuMessage("en-US", "{ count , number , integer }", { count: 1.6 })).toBe("2");
    expect(
      formatIcuMessage("en", "{ count , plural , one {one} other {other} }", { count: 2 }),
    ).toBe("other");
    expect(formatIcuMessage("en", "{_name} {$other}", { _name: "a", $other: "b" })).toBe("a b");
    expect(() => parseIcuMessage("{1name}")).toThrow("argument name");
    expect(() => parseIcuMessage("{name!}")).toThrow("argument name");
    expect(() => parseIcuMessage("{name")).toThrow("expected , or }");
  });

  it("validates currency skeletons and plural selectors exactly", () => {
    expect(formatIcuMessage("en-US", "{price, number, currency/eur}", { price: 12 })).toContain(
      "12",
    );
    expect(() => parseIcuMessage("{price, number, xcurrency/USD}")).toThrow("number style");
    expect(() => parseIcuMessage("{price, number, currency/USDx}")).toThrow("number style");
    expect(() => parseIcuMessage("{price, number, ::currency/US}")).toThrow("number style");
    expect(
      formatIcuMessage("en", "{n, plural, =-1.5 {negative} =10 {ten} other {other}}", {
        n: -1.5,
      }),
    ).toBe("negative");
    expect(
      formatIcuMessage("en", "{n, plural, =-1.5 {negative} =10 {ten} other {other}}", { n: 10 }),
    ).toBe("ten");
    expect(() => parseIcuMessage("{n, plural, =1x {x} other {y}}")).toThrow("invalid plural");
    expect(() => parseIcuMessage("{n, plural, =1. {x} other {y}}")).toThrow("invalid plural");
    expect(() => parseIcuMessage("{n, plural, offset:-1 other {y}}")).toThrow("plural offset");
    expect(() => parseIcuMessage("{n, plural, offset:0.5 other {y}}")).toThrow("plural offset");
    expect(formatIcuMessage("lv", "{n, plural, zero {zero} other {other}}", { n: 0 })).toBe("zero");
    expect(formatIcuMessage("ru", "{n, plural, many {many} other {other}}", { n: 5 })).toBe("many");
    expect(
      formatIcuMessage("en", "{kind, select, a-b_c1 {picked} other {other}}", { kind: "a-b_c1" }),
    ).toBe("picked");
  });

  it("keeps quoted braces and pounds literal inside choices", () => {
    expect(formatIcuMessage("en", "{n, plural, other {'#' and '}'}}", { n: 2 })).toBe("# and }");
    expect(formatIcuMessage("en", "a#b")).toBe("a#b");
    expect(formatIcuMessage("en", "")).toBe("");
  });
});

describe("translator formats", () => {
  it("renders simple and ICU dictionaries through their declared format", () => {
    const simple = validateI18nConfig({ locales: ["en", "ja"] }, "en"),
      icu = validateI18nConfig({ locales: ["en", "ja"], messageFormat: "icu" }, "en"),
      dictionaries = {
        en: { greeting: "Hello {name}", notes: "{count, plural, one {# note} other {# notes}}" },
        ja: { greeting: "こんにちは {name}", notes: "{count} 件" },
      };
    expect(
      createTranslator({ config: simple, dictionaries }).t("en", "greeting", { name: "Maya" }),
    ).toBe("Hello Maya");
    const translator = createTranslator({ config: icu, dictionaries });
    expect(translator.t("en", "notes", { count: 2 })).toBe("2 notes");
    expect(translator.t("en", "notes", { count: 1 })).toBe("1 note");
    expect(translator.t("ja", "notes", { count: 2 })).toBe("2 件");
  });

  it("checks ICU dictionaries in every locale and reports exact notes", () => {
    const icu = validateI18nConfig(
      { locales: ["en", "ja"], messageFormat: "icu", missingTranslation: "fallback" },
      "en",
    );
    expect(() =>
      checkDictionaries({ config: icu, dictionaries: { en: { a: "{x" }, ja: { a: "あ" } } }),
    ).toThrow("invalid message");
    expect(() =>
      checkDictionaries({ config: icu, dictionaries: { en: { a: "A" }, ja: { a: "{x" } } }),
    ).toThrow("invalid message");
    expect(
      checkDictionaries({
        config: icu,
        dictionaries: { en: { a: "A", b: "B" }, ja: { c: "C" } },
      }),
    ).toEqual([
      'kamski i18n: missing translation "a" for locale ja; the en message is used',
      'kamski i18n: missing translation "b" for locale ja; the en message is used',
      'kamski i18n: message "c" for locale ja has no en counterpart and is unused',
    ]);
  });
});

describe("mutation edge cases", () => {
  it("keeps exact error text and split paths", async () => {
    const { splitLocalePath, unknownLocaleError } = await import("./config.ts");
    const config = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    expect(unknownLocaleError("fr", config).message).toBe(
      'kamski i18n: unknown locale "fr" (declared locales: en, ja)',
    );
    expect(splitLocalePath("/ja", config)).toEqual({ locale: "ja", path: "/" });
    expect(() => createTranslator({ config, dictionaries: { en: {} } })).toThrow(
      "declared locales are en, ja",
    );
    expect(() => createTranslator({ config, dictionaries: { en: {}, fr: {}, ja: {} } })).toThrow(
      "declared locales are en, ja",
    );
  });

  it("parses exact nodes and choice offsets", () => {
    expect(parseIcuMessage("Hello {name}")).toEqual([
      { kind: "text", value: "Hello " },
      { kind: "argument", name: "name" },
    ]);
    expect(parseIcuMessage("{name}")).toEqual([{ kind: "argument", name: "name" }]);
    expect(formatIcuMessage("en", "{n, plural, offset:1 =1 {#} other {#}}", { n: 1 })).toBe("0");
    expect(
      formatIcuMessage("en", "{n, plural, offset:0 =1.55 {exact} other {other}}", { n: 1.55 }),
    ).toBe("exact");
    expect(() => parseIcuMessage("{n, plural, x=1 {x} other {y}}")).toThrow("invalid plural");
    expect(() => parseIcuMessage("{k, select, offset:1 {x} other {y}}")).toThrow("invalid select");
  });

  it("does not parse simple dictionaries as ICU", () => {
    const simple = validateI18nConfig({ locales: ["en", "ja"] }, "en"),
      dictionaries = {
        en: { notes: "{count, plural, one {# note} other {# notes}}" },
        ja: { notes: "{count" },
      };
    expect(checkDictionaries({ config: simple, dictionaries })).toEqual([]);
    expect(createTranslator({ config: simple, dictionaries }).t("en", "notes", { count: 2 })).toBe(
      "{count, plural, one {# note} other {# notes}}",
    );
  });
});

describe("icu parser end positions", () => {
  it("reports the end of the source for an unclosed nested message", () => {
    expect(() => parseIcuMessage("{n, plural, other {x")).toThrow(
      "invalid message at character 20: unclosed {",
    );
    expect(() => parseIcuMessage("{n, plural, other {'{x}")).toThrow(
      "invalid message at character 23: unclosed {",
    );
    expect(() => parseIcuMessage("{k, select, offset:1 other {y}}")).toThrow(
      'option "offset:1" of k must start with {',
    );
  });
});

describe("mutation selection anchors", () => {
  it("anchors split, select offset, and simple-format checks", async () => {
    const { splitLocalePath } = await import("./config.ts");
    const simple = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    expect(splitLocalePath("/ja", simple)?.path).toBe("/");
    expect(() => parseIcuMessage("{k, select, offset:1 {x} other {y}}")).toThrow(
      "invalid select option",
    );
    expect(
      checkDictionaries({
        config: simple,
        dictionaries: { en: { a: "{count" }, ja: { a: "{count", "validation.required": "{field" } },
      }),
    ).toEqual([]);
  });
});

describe("config shape and messagesDir", () => {
  it("rejects a function config and accepts a drive-like later segment", () => {
    expect(() => validateI18nConfig(() => undefined, "en")).toThrow(TypeError);
    expect(() => validateI18nConfig(() => undefined, "en")).toThrow("i18n must be an object");
    expect(validateI18nConfig({ locales: ["en"], messagesDir: "aC:/x" }, "en").messagesDir).toBe(
      "aC:/x",
    );
  });
});

describe("formatter cache keys", () => {
  it("keeps date, relative time, and list formatters apart by locale", () => {
    const date = new Date("2026-01-02T03:04:05Z");
    expect(formatDate("en-US", date, { dateStyle: "full", timeZone: "UTC" })).toBe(
      "Friday, January 2, 2026",
    );
    expect(formatDate("ja-JP", date, { dateStyle: "full", timeZone: "UTC" })).toContain("2026");
    expect(formatDate("ja-JP", date, { dateStyle: "full", timeZone: "UTC" })).not.toContain(
      "Friday",
    );
    expect(formatRelativeTime("en", -1, { numeric: "auto", unit: "day" })).toBe("yesterday");
    expect(formatRelativeTime("ja", -1, { numeric: "auto", unit: "day" })).toBe("昨日");
    expect(formatList("en", ["a", "b"])).toBe("a and b");
    expect(formatList("ja", ["a", "b"])).toBe("a、b");
  });
});

describe("ICU parsing edges", () => {
  it("reads selectors without surrounding spaces and two-digit offsets", () => {
    expect(formatIcuMessage("en", "{n, plural, other{x}}", { n: 2 })).toBe("x");
    expect(formatIcuMessage("en", "{n, plural, offset:12 other {#}}", { n: 20 })).toBe("8");
  });

  it("names the exact character for unclosed styles and options", () => {
    expect(() => parseIcuMessage("{n, number, integer")).toThrow(
      "invalid message at character 19: unclosed argument",
    );
    expect(() => parseIcuMessage("{n, plural, other}")).toThrow(
      'invalid message at character 17: option "other" of n must start with {',
    );
    expect(() => parseIcuMessage("{n, plural, other")).toThrow(
      'invalid message at character 17: option "other" of n must start with {',
    );
  });

  it("uppercases currency styles and keeps select nodes offset-free", () => {
    expect(parseIcuMessage("{price, number, currency/eur}")).toEqual([
      { kind: "number", name: "price", style: { currency: "EUR", kind: "currency" } },
    ]);
    expect(parseIcuMessage("{kind, select, a {A} other {B}}")).toEqual([
      {
        kind: "select",
        name: "kind",
        options: {
          all: [
            { message: [{ kind: "text", value: "A" }], selector: "a" },
            { message: [{ kind: "text", value: "B" }], selector: "other" },
          ],
          other: { message: [{ kind: "text", value: "B" }], selector: "other" },
        },
      },
    ]);
  });
});

describe("dictionary checks", () => {
  const icu = validateI18nConfig({ locales: ["en", "ja"], messageFormat: "icu" }, "en");
  const simple = validateI18nConfig({ locales: ["en", "ja"] }, "en");

  it("compares placeholders at the top level and inside choices", () => {
    expect(() =>
      checkDictionaries({
        config: icu,
        dictionaries: { en: { hello: "Hello {name}" }, ja: { hello: "こんにちは {other}" } },
      }),
    ).toThrow("must use the same placeholders");
    expect(() =>
      checkDictionaries({
        config: icu,
        dictionaries: {
          en: { notes: "{n, plural, other {{name} and {count}}}" },
          ja: { notes: "{n, plural, other {{other} and {count}}}" },
        },
      }),
    ).toThrow("must use the same placeholders");
    expect(() =>
      checkDictionaries({
        config: icu,
        dictionaries: {
          en: { notes: "{n, selectordinal, other {{name}}}" },
          ja: { notes: "{n, selectordinal, other {{other}}}" },
        },
      }),
    ).toThrow("must use the same placeholders");
    expect(() =>
      checkDictionaries({
        config: icu,
        dictionaries: {
          en: { label: "{kind, select, a {{name}} other {{name}}}" },
          ja: { label: "{kind, select, a {{other}} other {{other}}}" },
        },
      }),
    ).toThrow("must use the same placeholders");
  });

  it("lists expected and actual placeholder names in the error", () => {
    expect(() =>
      checkDictionaries({
        config: simple,
        dictionaries: { en: { pair: "{a} {b}" }, ja: { pair: "{c} {d}" } },
      }),
    ).toThrow(
      'message "pair" for locale ja must use the same placeholders as the en message (a, b), got (c, d)',
    );
  });

  it("exempts validation and page partial overrides", () => {
    expect(
      checkDictionaries({
        config: simple,
        dictionaries: {
          en: { hello: "Hello", "page.title": "Title", "validation.required": "Required" },
          ja: { hello: "こんにちは", "validation.extra": "追加" },
        },
      }),
    ).toEqual([]);
  });

  it("rejects invalid ICU messages in dictionaries", () => {
    expect(() =>
      checkDictionaries({
        config: icu,
        dictionaries: {
          en: { hello: "{n, plural, other {x}" },
          ja: { hello: "{n, plural, other {x}" },
        },
      }),
    ).toThrow('invalid message "hello" for locale en');
  });

  it("falls back to the default dictionary, not the last locale", () => {
    const config = validateI18nConfig(
      { locales: ["en", "ja"], missingTranslation: "fallback" },
      "en",
    );
    const translator = createTranslator({
      config,
      dictionaries: { en: { hello: "Hello" }, ja: {} },
    });
    expect(translator.t("ja", "hello")).toBe("Hello");
  });
});

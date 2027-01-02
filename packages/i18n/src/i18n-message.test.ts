import { describe, expect, it } from "vite-plus/test";
import { baseI18nConfig } from "./config.test-helpers.ts";
import { validateI18nConfig } from "./config.ts";
import { formatIcuMessage, parseIcuMessage } from "./icu.ts";
import {
  assertMessageDictionary,
  checkDictionaries,
  createTranslator,
  formatSimpleMessage,
} from "./message.ts";

const base = baseI18nConfig;

describe("simple messages", () => {
  it("substitutes named values", () => {
    expect(formatSimpleMessage("Hello {name}, {count} notes", { count: 3, name: "Maya" })).toBe(
      "Hello Maya, 3 notes",
    );
    expect(formatSimpleMessage("No values")).toBe("No values");
    expect(formatSimpleMessage("At {when}", { when: new Date("2026-01-02T00:00:00Z") })).toBe(
      "At 2026-01-02T00:00:00.000Z",
    );
    expect(() => formatSimpleMessage("Hello {name}")).toThrow("missing value");
  });
});

describe("ICU messages", () => {
  it("formats arguments, numbers, dates, and times", () => {
    expect(formatIcuMessage("en", "Hello {name}", { name: "Maya" })).toBe("Hello Maya");
    expect(formatIcuMessage("en-US", "{count, number}", { count: 1234.5 })).toBe("1,234.5");
    expect(formatIcuMessage("en-US", "{count, number, integer}", { count: 1234.6 })).toBe("1,235");
    expect(formatIcuMessage("en-US", "{ratio, number, percent}", { ratio: 0.25 })).toBe("25%");
    expect(formatIcuMessage("en-US", "{price, number, currency/USD}", { price: 12 })).toBe(
      "$12.00",
    );
    expect(formatIcuMessage("en-US", "{price, number, ::currency/eur}", { price: 12 })).toContain(
      "12",
    );
    expect(formatIcuMessage("en-US", "{ratio, number, ::percent}", { ratio: 0.5 })).toBe("50%");
    expect(formatIcuMessage("en-US", "{count, number, ::integer}", { count: 2.6 })).toBe("3");
    const date = new Date("2026-01-02T03:04:05Z");
    expect(formatIcuMessage("en-US", "{when, date, medium}", { when: date })).toContain("2026");
    expect(formatIcuMessage("en-US", "{when, date}", { when: date.getTime() })).toContain("2026");
    expect(formatIcuMessage("en-US", "{when, time, short}", { when: date })).toMatch(/\d/u);
    expect(formatIcuMessage("en", "At {when}", { when: date })).toBe("At 2026-01-02T03:04:05.000Z");
    expect(formatIcuMessage("en", "Flag {flag}", { flag: "yes" })).toBe("Flag yes");
  });

  it("formats plurals with exact matches, offsets, and nesting", () => {
    const message = "{count, plural, =0 {No notes} one {# note} other {# notes for {name}}}";
    expect(formatIcuMessage("en", message, { count: 0, name: "Maya" })).toBe("No notes");
    expect(formatIcuMessage("en", message, { count: 1, name: "Maya" })).toBe("1 note");
    expect(formatIcuMessage("en", message, { count: 5, name: "Maya" })).toBe("5 notes for Maya");
    expect(formatIcuMessage("ja", "{count, plural, other {# 件}}", { count: 2 })).toBe("2 件");
    const offset = "{count, plural, offset:1 =0 {none} =1 {you} other {you and # others}}";
    expect(formatIcuMessage("en", offset, { count: 0 })).toBe("none");
    expect(formatIcuMessage("en", offset, { count: 1 })).toBe("you");
    expect(formatIcuMessage("en", offset, { count: 4 })).toBe("you and 3 others");
    expect(formatIcuMessage("en", "{count, plural, one {one} other {other}}", { count: 2 })).toBe(
      "other",
    );
  });

  it("formats selectordinal and select", () => {
    const ordinal = "{place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
    expect(formatIcuMessage("en", ordinal, { place: 1 })).toBe("1st");
    expect(formatIcuMessage("en", ordinal, { place: 2 })).toBe("2nd");
    expect(formatIcuMessage("en", ordinal, { place: 3 })).toBe("3rd");
    expect(formatIcuMessage("en", ordinal, { place: 4 })).toBe("4th");
    const select = "{kind, select, article {An article} note {A note} other {Something}}";
    expect(formatIcuMessage("en", select, { kind: "note" })).toBe("A note");
    expect(formatIcuMessage("en", select, { kind: "other-kind" })).toBe("Something");
    expect(formatIcuMessage("en", "{kind, select, other {#}}", { kind: "x" })).toBe("#");
  });

  it("handles apostrophe quoting", () => {
    expect(formatIcuMessage("en", "It''s {name}", { name: "Maya" })).toBe("It's Maya");
    expect(formatIcuMessage("en", "'{name}' is literal", { name: "Maya" })).toBe(
      "{name} is literal",
    );
    expect(formatIcuMessage("en", "don't stop")).toBe("don't stop");
    expect(formatIcuMessage("en", "'{a}' '{b}'")).toBe("{a} {b}");
    expect(formatIcuMessage("en", "'{unclosed")).toBe("{unclosed");
    expect(formatIcuMessage("en", "a '|' b")).toBe("a | b");
    expect(formatIcuMessage("en", "'{a}''b}'")).toBe("{a}'b}");
  });

  it("rejects invalid messages and values", () => {
    expect(() => parseIcuMessage("Hello }")).toThrow("unmatched }");
    expect(() => parseIcuMessage("{count, plural, other {x}")).toThrow("unclosed");
    expect(() => parseIcuMessage("{count, plural, other {x")).toThrow("unclosed {");
    expect(() => parseIcuMessage("{123}")).toThrow("argument name");
    expect(() => parseIcuMessage("{name")).toThrow("expected , or }");
    expect(() => parseIcuMessage("{name, spellout}")).toThrow("unknown argument type");
    expect(() => parseIcuMessage("{count, number,}")).toThrow("empty style");
    expect(() => parseIcuMessage("{count, number, percent")).toThrow("unclosed argument");
    expect(() => parseIcuMessage("{count, number, ordinal}")).toThrow("number style must be");
    expect(() => parseIcuMessage("{when, date, huge}")).toThrow("date/time style");
    expect(() => parseIcuMessage("{count, plural}")).toThrow("must declare options");
    expect(() => parseIcuMessage("{count, plural, one {x}}")).toThrow("other option");
    expect(() => parseIcuMessage("{count, plural, one {x} one {y} other {z}}")).toThrow(
      "duplicate option",
    );
    expect(() => parseIcuMessage("{count, plural, some {x} other {y}}")).toThrow(
      "invalid plural option",
    );
    expect(() => parseIcuMessage("{kind, select, a!b {x} other {y}}")).toThrow(
      "invalid select option",
    );
    expect(() => parseIcuMessage("{count, plural, offset:x other {y}}")).toThrow("plural offset");
    expect(() => parseIcuMessage("{count, plural, one x other {y}}")).toThrow("must start with {");
    expect(() => formatIcuMessage("en", "{count, number}", { count: "3" })).toThrow(
      "must be a finite number",
    );
    expect(() => formatIcuMessage("en", "{when, date}", { when: "today" })).toThrow(
      "must be a Date",
    );
    expect(() => formatIcuMessage("en", "{name}")).toThrow("missing value");
  });
});

describe("translator", () => {
  const dictionaries = {
    en: { greeting: "Hello {name}", notes: "{count, plural, one {# note} other {# notes}}" },
    ja: { greeting: "こんにちは {name}" },
  };

  it("renders simple messages and reports missing keys", () => {
    const translator = createTranslator({ config: base, dictionaries });
    expect(translator.t("ja", "greeting", { name: "Maya" })).toBe("こんにちは Maya");
    expect(translator.has("ja", "notes")).toBe(false);
    expect(translator.has("en", "notes")).toBe(true);
    expect(() => translator.t("ja", "notes", { count: 2 })).toThrow("missing message");
    expect(() => translator.t("fr", "greeting")).toThrow("unknown locale");
    expect(translator.has("fr", "greeting")).toBe(false);
  });

  it("falls back to the default locale when declared", () => {
    const config = validateI18nConfig(
      {
        locales: ["en", "ja"],
        messageFormat: "icu",
        missingTranslation: "fallback",
      },
      "en",
    );
    const translator = createTranslator({ config, dictionaries });
    expect(translator.t("ja", "notes", { count: 2 })).toBe("2 notes");
    expect(translator.t("ja", "notes", { count: 1 })).toBe("1 note");
    expect(() => translator.t("ja", "absent")).toThrow("missing message");
    expect(() => translator.t("en", "absent")).toThrow("missing message");
  });

  it("rejects incomplete dictionary sets", () => {
    expect(() => createTranslator({ config: base, dictionaries: { en: {} } })).toThrow(
      "missing message dictionary for locale ja",
    );
    expect(() =>
      createTranslator({ config: base, dictionaries: { en: {}, fr: {}, ja: {} } }),
    ).toThrow("undeclared locale");
    expect(() => assertMessageDictionary("en", null)).toThrow("must be an object");
    expect(() => assertMessageDictionary("en", { key: 3 })).toThrow("must be a string");
    expect(() => assertMessageDictionary("en", { "": "x" })).toThrow("must be a string");
    expect(assertMessageDictionary("en", { key: "value" })).toEqual({ key: "value" });
  });

  it("checks missing, extra, and invalid translations at build time", () => {
    expect(() => checkDictionaries({ config: base, dictionaries })).toThrow(
      'missing translation "notes" for locale ja',
    );
    const fallback = validateI18nConfig(
      {
        locales: ["en", "ja"],
        missingTranslation: "fallback",
      },
      "en",
    );
    expect(
      checkDictionaries({
        config: fallback,
        dictionaries: { en: { a: "A" }, ja: { b: "B" } },
      }),
    ).toEqual([
      'kamski i18n: missing translation "a" for locale ja; the en message is used',
      'kamski i18n: message "b" for locale ja has no en counterpart and is unused',
    ]);
    expect(
      checkDictionaries({ config: base, dictionaries: { en: { a: "A" }, ja: { a: "あ" } } }),
    ).toEqual([]);
    const icu = validateI18nConfig(
      {
        locales: ["en", "ja"],
        messageFormat: "icu",
      },
      "en",
    );
    expect(() =>
      checkDictionaries({
        config: icu,
        dictionaries: { en: { a: "{x, plural, one {y}}" }, ja: { a: "あ" } },
      }),
    ).toThrow('invalid message "a" for locale en: fix the message syntax');
    expect(() =>
      checkDictionaries({ config: icu, dictionaries: { en: { a: "A" }, ja: { a: "{x" } } }),
    ).toThrow("invalid message");
  });
});

describe("checkDictionaries with empty dictionaries", () => {
  it("reports nothing when no dictionary carries keys", () => {
    expect(checkDictionaries({ config: base, dictionaries: {} })).toEqual([]);
  });
});

describe("plural category fallback", () => {
  it("uses other when the selected category is not declared", () => {
    expect(formatIcuMessage("en", "{n, plural, =0 {none} other {# items}}", { n: 1 })).toBe(
      "1 items",
    );
  });
});

describe("validation message dictionary keys", () => {
  it("accepts partial validation overrides in any locale", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    expect(
      checkDictionaries({
        config,
        dictionaries: {
          en: { greeting: "Hello", "validation.required": "{field} must be present" },
          ja: { greeting: "こんにちは", "validation.string_too_short": "{field} が短い" },
        },
      }),
    ).toEqual([]);
  });

  it("parses validation overrides as ICU messages under the icu format", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"], messageFormat: "icu" }, "en");
    expect(() =>
      checkDictionaries({
        config,
        dictionaries: {
          en: { greeting: "Hello" },
          ja: { greeting: "こんにちは", "validation.required": "{field" },
        },
      }),
    ).toThrow("invalid message");
    expect(
      checkDictionaries({
        config,
        dictionaries: {
          en: { greeting: "Hello", "validation.required": "{field} is required" },
          ja: { greeting: "こんにちは", "validation.required": "{field} は必須です" },
        },
      }),
    ).toEqual([]);
  });
});

describe("page message dictionary keys", () => {
  it("accepts partial page overrides in any locale", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    expect(
      checkDictionaries({
        config,
        dictionaries: {
          en: { greeting: "Hello", "page.loading": "Please wait" },
          ja: { greeting: "こんにちは", "page.retry": "再試行" },
        },
      }),
    ).toEqual([]);
  });

  it("parses page overrides as ICU messages under the icu format", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"], messageFormat: "icu" }, "en");
    expect(() =>
      checkDictionaries({
        config,
        dictionaries: {
          en: { greeting: "Hello" },
          ja: { greeting: "こんにちは", "page.loading": "{field" },
        },
      }),
    ).toThrow("invalid message");
  });
});

describe("prototype-named keys and values", () => {
  it("treats inherited Object members as missing values, not supplied ones", () => {
    expect(() => formatSimpleMessage("hi {toString}", {})).toThrow("missing value");
    expect(() => formatSimpleMessage("hi {constructor}", {})).toThrow("missing value");
    expect(() => formatIcuMessage("en", "hi {toString}", {})).toThrow("missing value");
    expect(() => formatIcuMessage("en", "{valueOf, number}", {})).toThrow("missing value");
    expect(formatSimpleMessage("hi {toString}", { toString: "own" })).toBe("hi own");
    expect(formatIcuMessage("en", "hi {toString}", { toString: "own" })).toBe("hi own");
  });

  it("keeps a __proto__ message key instead of dropping it", () => {
    const dictionary = assertMessageDictionary(
      "en",
      Object.fromEntries([
        ["__proto__", "proto message"],
        ["greeting", "Hello"],
      ]),
    );
    expect(Object.hasOwn(dictionary, "__proto__")).toBe(true);
    expect(Object.keys(dictionary).toSorted()).toEqual(["__proto__", "greeting"]);
    const translator = createTranslator({
      config: base,
      dictionaries: {
        en: Object.fromEntries([
          ["__proto__", "proto message"],
          ["greeting", "Hello"],
        ]),
        ja: Object.fromEntries([
          ["__proto__", "proto ja"],
          ["greeting", "こんにちは"],
        ]),
      },
    });
    expect(translator.has("en", "__proto__")).toBe(true);
    expect(translator.t("en", "__proto__")).toBe("proto message");
    expect(translator.t("ja", "__proto__")).toBe("proto ja");
  });

  it("reports inherited Object members as missing messages", () => {
    const translator = createTranslator({
      config: base,
      dictionaries: { en: { greeting: "Hello" }, ja: { greeting: "こんにちは" } },
    });
    expect(translator.has("en", "toString")).toBe(false);
    expect(translator.has("en", "constructor")).toBe(false);
    expect(translator.has("toString", "greeting")).toBe(false);
    expect(() => translator.t("en", "toString")).toThrow("missing message");
    expect(() => translator.t("toString", "greeting")).toThrow("unknown locale");
  });

  it("checks __proto__ translations against each other", () => {
    const en = Object.fromEntries([["__proto__", "Hello {name}"]]);
    const ja = Object.fromEntries([["__proto__", "こんにちは {name}"]]);
    expect(checkDictionaries({ config: base, dictionaries: { en, ja } })).toEqual([]);
    expect(() =>
      checkDictionaries({ config: base, dictionaries: { en, ja: { greeting: "x" } } }),
    ).toThrow('missing translation "__proto__" for locale ja');
  });
});

describe("ICU pound sign and selector uniqueness", () => {
  it("replaces # inside a select nested in a plural", () => {
    const message =
      "{n, plural, one {{g, select, f {# item} other {# thing}}} other {{g, select, f {# items} other {# things}}}}";
    expect(formatIcuMessage("en", message, { g: "f", n: 1 })).toBe("1 item");
    expect(formatIcuMessage("en", message, { g: "x", n: 3 })).toBe("3 things");
    const offset = "{n, plural, offset:1 other {{g, select, f {# more} other {# others}}}}";
    expect(formatIcuMessage("en", offset, { g: "f", n: 4 })).toBe("3 more");
    expect(
      formatIcuMessage("en", "{n, plural, other {{g, select, f {'#'} other {#}}}}", {
        g: "f",
        n: 2,
      }),
    ).toBe("#");
  });

  it("binds # to the innermost enclosing plural", () => {
    const message = "{a, plural, other {outer # {b, plural, other {inner #}} again #}}";
    expect(formatIcuMessage("en", message, { a: 5, b: 2 })).toBe("outer 5 inner 2 again 5");
    const inSelect = "{g, select, f {{n, plural, other {# items}}} other {none}}";
    expect(formatIcuMessage("en", inSelect, { g: "f", n: 2 })).toBe("2 items");
  });

  it("rejects numerically duplicate exact selectors and misplaced offsets", () => {
    expect(() => parseIcuMessage("{n, plural, =1 {a} =1.0 {b} other {c}}")).toThrow(
      "duplicate option",
    );
    expect(() => parseIcuMessage("{n, plural, =0 {a} =-0 {b} other {c}}")).toThrow(
      "duplicate option",
    );
    expect(() => parseIcuMessage("{n, plural, other {a} offset:1}")).toThrow("plural offset");
    expect(() => parseIcuMessage("{n, plural, offset:1 offset:2 other {a}}")).toThrow(
      "plural offset",
    );
  });
});

import { describe, expect, it } from "vite-plus/test";
import { localizePath, splitLocalePath, validateI18nConfig } from "./config.ts";
import { checkDictionaries, createTranslator } from "./message.ts";

describe("dictionary placeholder agreement", () => {
  it("rejects a translation whose placeholders differ from the default locale", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    expect(() =>
      checkDictionaries({
        config,
        dictionaries: {
          en: { greeting: "Hello {name}" },
          ja: { greeting: "こんにちは {nombre}" },
        },
      }),
    ).toThrow("greeting");
  });

  it("accepts the same placeholders in another order", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    expect(
      checkDictionaries({
        config,
        dictionaries: {
          en: { pair: "{a} and {b}" },
          ja: { pair: "{b} と {a}" },
        },
      }),
    ).toEqual([]);
  });
});

describe("declaration snapshots", () => {
  it("ignores locales mutated after validation", () => {
    const locales = ["en", "ja"];
    const config = validateI18nConfig({ locales }, "en");
    locales.push("fr");
    expect(config.locales).toEqual(["en", "ja"]);
  });

  it("ignores dictionaries mutated after translator creation", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    const dictionaries: Record<string, Record<string, string>> = {
      en: { greeting: "Hello" },
      ja: { greeting: "こんにちは" },
    };
    const translator = createTranslator({ config, dictionaries });
    const ja = dictionaries["ja"] as Record<string, string>;
    ja["greeting"] = "changed";
    expect(translator.t("ja", "greeting")).toBe("こんにちは");
  });
});

describe("localized path suffixes", () => {
  it("preserves query and fragment suffixes", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    expect(localizePath("/articles?tag=x#top", "ja", config)).toBe("/ja/articles?tag=x#top");
    expect(splitLocalePath("/ja/articles?tag=x#top", config)).toEqual({
      locale: "ja",
      path: "/articles?tag=x#top",
    });
  });
});

import { formatIcuMessage } from "./icu.ts";
import { formatSimpleMessage } from "./message.ts";

describe("message value rendering", () => {
  it("renders boolean and list values", () => {
    expect(formatSimpleMessage("Flag {flag}: {types}", { flag: true, types: ["a", "b"] })).toBe(
      "Flag true: a, b",
    );
    expect(formatIcuMessage("en", "Flag {flag}: {types}", { flag: false, types: ["a"] })).toBe(
      "Flag false: a",
    );
  });

  it("rejects an invalid date value", () => {
    expect(() => formatIcuMessage("en", "{when, date}", { when: new Date(Number.NaN) })).toThrow(
      "must be a Date",
    );
  });
});

describe("dictionary checks", () => {
  it("rejects extra keys and undeclared locales under the error policy", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"] }, "en");
    expect(() =>
      checkDictionaries({ config, dictionaries: { en: { a: "A" }, ja: { a: "あ", b: "B" } } }),
    ).toThrow("has no en counterpart");
    expect(() =>
      checkDictionaries({ config, dictionaries: { en: {}, fr: {}, ja: {} } }),
    ).toThrow("undeclared locale");
  });

  it("rejects ICU placeholder mismatches", () => {
    const config = validateI18nConfig({ locales: ["en", "ja"], messageFormat: "icu" }, "en");
    expect(() =>
      checkDictionaries({
        config,
        dictionaries: {
          en: { notes: "{count, plural, other {# notes}}" },
          ja: { notes: "{total} 件" },
        },
      }),
    ).toThrow("notes");
  });
});

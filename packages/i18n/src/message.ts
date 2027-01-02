import { unknownLocaleError, type ResolvedI18nConfig } from "./config.ts";
import {
  formatIcuMessage,
  icuPlaceholderNames,
  parseIcuMessage,
  renderMessageValue,
  type MessageValues,
} from "./icu.ts";

export type { MessageValue, MessageValues } from "./icu.ts";

export type MessageDictionary = Readonly<Record<string, string>>;

export type MessageDictionaries = Readonly<Record<string, MessageDictionary>>;

export interface Translator {
  t(locale: string, key: string, values?: MessageValues): string;
  has(locale: string, key: string): boolean;
}

const SIMPLE_PLACEHOLDER = /\{(?<name>[A-Za-z_$][A-Za-z0-9_$]*)\}/gu;

function ownMessage(dictionary: MessageDictionary, key: string): string | undefined {
  return Object.hasOwn(dictionary, key) ? dictionary[key] : undefined;
}

export function formatSimpleMessage(source: string, values: MessageValues = {}): string {
  return source.replaceAll(SIMPLE_PLACEHOLDER, (_placeholder, name: string) => {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    if (value === undefined) {
      throw new Error(`kamski i18n: missing value for argument ${JSON.stringify(name)}`);
    }
    return renderMessageValue(value);
  });
}

export function assertMessageDictionary(locale: string, value: unknown): MessageDictionary {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(
      `kamski i18n: message dictionary for locale ${locale} must be an object of message strings`,
    );
  }
  const dictionary: Record<string, string> = {};
  for (const [key, message] of Object.entries(value)) {
    if (key === "" || typeof message !== "string") {
      throw new TypeError(
        `kamski i18n: message ${JSON.stringify(key)} for locale ${locale} must be a string with a non-empty key`,
      );
    }
    Object.defineProperty(dictionary, key, {
      configurable: true,
      enumerable: true,
      value: message,
      writable: true,
    });
  }
  return dictionary;
}

function declaredDictionaries(
  config: ResolvedI18nConfig,
  dictionaries: MessageDictionaries,
  requireAll: boolean,
): { byLocale: Record<string, MessageDictionary>; defaultDictionary: MessageDictionary } {
  for (const locale of Object.keys(dictionaries)) {
    if (!config.locales.includes(locale)) {
      throw new Error(
        `kamski i18n: message dictionary for undeclared locale ${locale} (declared locales are ${config.locales.join(", ")})`,
      );
    }
  }
  const byLocale: Record<string, MessageDictionary> = {};
  let defaultDictionary: MessageDictionary = {};
  for (const locale of config.locales) {
    const dictionary = Object.hasOwn(dictionaries, locale) ? dictionaries[locale] : undefined;
    if (dictionary === undefined && requireAll) {
      throw new Error(
        `kamski i18n: missing message dictionary for locale ${locale} (declared locales are ${config.locales.join(", ")})`,
      );
    }
    const resolved = dictionary === undefined ? {} : assertMessageDictionary(locale, dictionary);
    byLocale[locale] = resolved;
    if (locale === config.defaultLocale) {
      defaultDictionary = resolved;
    }
  }
  return { byLocale, defaultDictionary };
}

export function createTranslator(args: {
  config: ResolvedI18nConfig;
  dictionaries: MessageDictionaries;
}): Translator {
  const { config } = args;
  const { byLocale, defaultDictionary } = declaredDictionaries(config, args.dictionaries, true);
  return {
    has: (locale, key): boolean => {
      const dictionary = Object.hasOwn(byLocale, locale) ? byLocale[locale] : undefined;
      return dictionary !== undefined && ownMessage(dictionary, key) !== undefined;
    },
    t: (locale, key, values = {}): string => {
      const dictionary = Object.hasOwn(byLocale, locale) ? byLocale[locale] : undefined;
      if (dictionary === undefined) {
        throw unknownLocaleError(locale, config);
      }
      let message = ownMessage(dictionary, key);
      let messageLocale = locale;
      if (message === undefined && config.missingTranslation === "fallback") {
        message = ownMessage(defaultDictionary, key);
        messageLocale = config.defaultLocale;
      }
      if (message === undefined) {
        throw new Error(`kamski i18n: missing message ${JSON.stringify(key)} for locale ${locale}`);
      }
      return config.messageFormat === "icu"
        ? formatIcuMessage(messageLocale, message, values)
        : formatSimpleMessage(message, values);
    },
  };
}

function isPartialOverrideKey(key: string): boolean {
  return key.startsWith("validation.") || key.startsWith("page.");
}

function placeholderNames(config: ResolvedI18nConfig, message: string): Set<string> {
  if (config.messageFormat === "icu") {
    return icuPlaceholderNames(parseIcuMessage(message));
  }
  const names = new Set<string>();
  message.replaceAll(SIMPLE_PLACEHOLDER, (_placeholder, name: string) => {
    names.add(name);
    return "";
  });
  return names;
}

function parseDictionaryMessages(
  config: ResolvedI18nConfig,
  dictionaries: Record<string, MessageDictionary>,
): void {
  if (config.messageFormat !== "icu") {
    return;
  }
  for (const [locale, dictionary] of Object.entries(dictionaries)) {
    for (const [key, message] of Object.entries(dictionary)) {
      try {
        parseIcuMessage(message);
      } catch (error) {
        throw new Error(
          `kamski i18n: invalid message ${JSON.stringify(key)} for locale ${locale}: fix the message syntax`,
          { cause: error },
        );
      }
    }
  }
}

function assertPlaceholderAgreement(args: {
  config: ResolvedI18nConfig;
  locale: string;
  key: string;
  expected: string;
  actual: string;
}): void {
  const { actual, config, expected, key, locale } = args;
  const expectedNames = placeholderNames(config, expected);
  const actualNames = placeholderNames(config, actual);
  const same =
    expectedNames.size === actualNames.size &&
    [...expectedNames].every((name) => actualNames.has(name));
  if (!same) {
    throw new Error(
      `kamski i18n: message ${JSON.stringify(key)} for locale ${locale} must use the same placeholders as the ${config.defaultLocale} message (${[...expectedNames].join(", ")}), got (${[...actualNames].join(", ")})`,
    );
  }
}

export function checkDictionaries(args: {
  config: ResolvedI18nConfig;
  dictionaries: MessageDictionaries;
}): string[] {
  const { config } = args;
  const { byLocale, defaultDictionary: fallback } = declaredDictionaries(
    config,
    args.dictionaries,
    false,
  );
  parseDictionaryMessages(config, byLocale);
  const notes: string[] = [];
  for (const [locale, dictionary] of Object.entries(byLocale).filter(
    ([entry]) => entry !== config.defaultLocale,
  )) {
    for (const [key, expected] of Object.entries(fallback).filter(
      ([entryKey]) => !isPartialOverrideKey(entryKey),
    )) {
      const message = ownMessage(dictionary, key);
      if (message === undefined) {
        if (config.missingTranslation === "error") {
          throw new Error(
            `kamski i18n: missing translation ${JSON.stringify(key)} for locale ${locale}`,
          );
        }
        notes.push(
          `kamski i18n: missing translation ${JSON.stringify(key)} for locale ${locale}; the ${config.defaultLocale} message is used`,
        );
      } else {
        assertPlaceholderAgreement({ actual: message, config, expected, key, locale });
      }
    }
    for (const key of Object.keys(dictionary)) {
      if (!isPartialOverrideKey(key) && ownMessage(fallback, key) === undefined) {
        if (config.missingTranslation === "error") {
          throw new Error(
            `kamski i18n: message ${JSON.stringify(key)} for locale ${locale} has no ${config.defaultLocale} counterpart and is unused`,
          );
        }
        notes.push(
          `kamski i18n: message ${JSON.stringify(key)} for locale ${locale} has no ${config.defaultLocale} counterpart and is unused`,
        );
      }
    }
  }
  return notes;
}

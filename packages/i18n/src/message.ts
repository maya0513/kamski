import { unknownLocaleError, type ResolvedI18nConfig } from "./config.ts";
import {
  formatNodes,
  messageValue,
  parseIcuMessage,
  type MessageValues,
  type MessageNode,
} from "./icu.ts";
import { isRecord } from "@kamski-js/core/internal";

export type { MessageValues } from "./icu.ts";
export type MessageDictionary = Record<string, string>;
export type MessageDictionaries = Record<string, MessageDictionary>;

export function formatSimpleMessage(source: string, values: MessageValues = {}): string {
  return source.replaceAll(/\{(?<name>[A-Za-z_$][A-Za-z0-9_$]*)\}/gu, (_match, name: string) => {
    const value = messageValue(values, name);
    return value instanceof Date ? value.toISOString() : String(value);
  });
}

export function assertMessageDictionary(locale: string, value: unknown): MessageDictionary {
  if (!isRecord(value)) {
    throw new TypeError(`kamski i18n: messages for ${locale} must be an object of strings`);
  }
  const out: MessageDictionary = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string") {
      throw new TypeError(
        `kamski i18n: message ${JSON.stringify(key)} for ${locale} must be a string`,
      );
    }
    if (key.length === 0) {
      throw new Error(`kamski i18n: message ${JSON.stringify(key)} for ${locale} must be a string`);
    }
    out[key] = entry;
  }
  return out;
}

export interface Translator {
  t(locale: string, key: string, values?: MessageValues): string;
  has(locale: string, key: string): boolean;
}

export function createTranslator(args: {
  config: ResolvedI18nConfig;
  dictionaries: MessageDictionaries;
}): Translator {
  const { config } = args;
  const dictionaries = new Map<string, MessageDictionary>();
  for (const locale of config.locales) {
    const dictionary = args.dictionaries[locale];
    if (dictionary === undefined) {
      throw new Error(
        `kamski i18n: missing message dictionary for locale ${locale}: declared locales are ${config.locales.join(", ")}`,
      );
    }
    dictionaries.set(locale, assertMessageDictionary(locale, dictionary));
  }
  for (const locale of Object.keys(args.dictionaries)) {
    if (!dictionaries.has(locale)) {
      throw new Error(
        `kamski i18n: dictionary for undeclared locale ${JSON.stringify(locale)}: declared locales are ${config.locales.join(", ")}`,
      );
    }
  }
  const parsed = new Map<string, MessageNode[]>();
  const render = (locale: string, source: string, values: MessageValues): string => {
    if (config.messageFormat === "simple") {
      return formatSimpleMessage(source, values);
    }
    const cacheKey = `${locale}\0${source}`;
    let nodes = parsed.get(cacheKey);
    if (nodes === undefined) {
      nodes = parseIcuMessage(source);
      parsed.set(cacheKey, nodes);
    }
    return formatNodes(nodes, { locale, values });
  };
  return {
    has: (locale: string, key: string): boolean => dictionaries.get(locale)?.[key] !== undefined,
    t: (locale: string, key: string, values: MessageValues = {}): string => {
      const dictionary = dictionaries.get(locale);
      if (dictionary === undefined) {
        throw unknownLocaleError(locale, config);
      }
      const source = dictionary[key];
      if (source !== undefined) {
        return render(locale, source, values);
      }
      if (config.missingTranslation === "fallback" && locale !== config.defaultLocale) {
        const fallback = dictionaries.get(config.defaultLocale)?.[key];
        if (fallback !== undefined) {
          return render(config.defaultLocale, fallback, values);
        }
      }
      throw new Error(
        `kamski i18n: missing message ${JSON.stringify(key)} for locale ${locale}: add it to the ${locale} dictionary`,
      );
    },
  };
}

function isFrameworkMessageKey(key: string): boolean {
  return key.startsWith("validation.") || key.startsWith("page.");
}

export function checkDictionaries(args: {
  config: ResolvedI18nConfig;
  dictionaries: MessageDictionaries;
}): string[] {
  const { config } = args;
  const notes: string[] = [];
  const defaultDictionary = args.dictionaries[config.defaultLocale] ?? {};
  if (config.messageFormat === "icu") {
    for (const value of Object.values(defaultDictionary)) {
      parseIcuMessage(value);
    }
  }
  for (const locale of config.locales.filter((entry) => entry !== config.defaultLocale)) {
    const dictionary = args.dictionaries[locale] ?? {};
    checkLocaleDictionary({ config, defaultDictionary, dictionary, locale, notes });
  }
  return notes;
}

function checkLocaleDictionary(args: {
  config: ResolvedI18nConfig;
  defaultDictionary: Record<string, string>;
  dictionary: Record<string, string>;
  locale: string;
  notes: string[];
}): void {
  const { config, defaultDictionary, dictionary, locale, notes } = args;
  for (const key of Object.keys(defaultDictionary).toSorted()) {
    const entry = dictionary[key];
    if (entry === undefined) {
      if (!isFrameworkMessageKey(key)) {
        const message = `kamski i18n: missing translation ${JSON.stringify(key)} for locale ${locale}`;
        if (config.missingTranslation === "error") {
          throw new Error(message);
        }
        notes.push(`${message}; the ${config.defaultLocale} message is used`);
      }
    } else if (config.messageFormat === "icu") {
      parseIcuMessage(entry);
    }
  }
  for (const key of Object.keys(dictionary).toSorted()) {
    const entry = dictionary[key];
    if (defaultDictionary[key] === undefined && entry !== undefined) {
      if (isFrameworkMessageKey(key)) {
        if (config.messageFormat === "icu") {
          parseIcuMessage(entry);
        }
      } else {
        notes.push(
          `kamski i18n: message ${JSON.stringify(key)} for locale ${locale} has no ${config.defaultLocale} counterpart and is unused`,
        );
      }
    }
  }
}

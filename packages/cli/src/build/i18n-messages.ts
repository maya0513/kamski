import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { scanFiles } from "./build-helpers.ts";
import type { ContentBundleBuilder } from "./content-collections.ts";
import type { FrameworkAlias } from "./framework-paths.ts";
import { quotedPath } from "./posix-path.ts";
import { validationMessageTemplates } from "@kamski-js/validation";
import { isRecord } from "@kamski-js/core/internal";
import { writeFileWithDirs } from "@kamski-js/core/node";
import {
  assertMessageDictionary,
  checkDictionaries,
  type MessageDictionaries,
} from "@kamski-js/i18n/internal";
import type { KamskiConfig } from "@kamski-js/frontend/internal/build";
import type { ResolvedI18nConfig } from "@kamski-js/i18n";

export function i18nModuleSource(args: {
  config: ResolvedI18nConfig;
  dictionaries: MessageDictionaries;
}): string {
  const keys = Object.keys(args.dictionaries[args.config.defaultLocale] ?? {}).toSorted();
  const keyUnion = keys.length === 0 ? "never" : keys.map((key) => JSON.stringify(key)).join(" | ");
  const localeUnion = args.config.locales.map((locale) => JSON.stringify(locale)).join(" | ");
  return [
    'import { createFormatters, createTranslator, localizePath, splitLocalePath } from "@kamski-js/i18n";',
    'import type { LocaleFormatters, MessageValues, ResolvedI18nConfig } from "@kamski-js/i18n";',
    "",
    `export type Locale = ${localeUnion};`,
    `export type MessageKey = ${keyUnion};`,
    `export const i18nConfig: ResolvedI18nConfig = ${JSON.stringify(args.config)};`,
    `export const locales: readonly Locale[] = ${JSON.stringify(args.config.locales)};`,
    `export const defaultLocale: Locale = ${JSON.stringify(args.config.defaultLocale)};`,
    `const translator = createTranslator({ config: i18nConfig, dictionaries: ${JSON.stringify(args.dictionaries)} });`,
    "",
    "export function t(locale: Locale, key: MessageKey, values?: MessageValues): string {",
    "  return translator.t(locale, key, values);",
    "}",
    "",
    "export function hasMessage(locale: Locale, key: MessageKey): boolean {",
    "  return translator.has(locale, key);",
    "}",
    "",
    "export function localizedPath(path: string, locale: Locale): string {",
    "  return localizePath(path, locale, i18nConfig);",
    "}",
    "",
    "export function unlocalizedPath(pathname: string): string {",
    "  const split = splitLocalePath(pathname, i18nConfig);",
    "  return split === null ? pathname : split.path;",
    "}",
    "",
    "export function localeFromPath(pathname: string): Locale | null {",
    "  const split = splitLocalePath(pathname, i18nConfig);",
    "  return split === null ? null : (locales.find((locale) => locale === split.locale) ?? null);",
    "}",
    "",
    "export function formatters(locale: Locale): LocaleFormatters {",
    "  return createFormatters(locale);",
    "}",
    "",
  ].join("\n");
}

export function emptyI18nModuleSource(): string {
  return [
    "export type Locale = never;",
    "export type MessageKey = never;",
    "export const locales: readonly Locale[] = [];",
    "",
  ].join("\n");
}

async function loadDictionaryFile(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  buildBundle: ContentBundleBuilder;
  file: string;
  locale: string;
}): Promise<unknown> {
  if (args.file.endsWith(".json")) {
    const source = await readFile(args.file, "utf8");
    try {
      const parsed: unknown = JSON.parse(source);
      return parsed;
    } catch (error) {
      throw new Error(
        `kamski i18n: ${args.file} is not valid JSON: fix the JSON syntax in that file`,
        {
          cause: error,
        },
      );
    }
  }
  const entry = join(args.workDir, "internal", `entry-messages-${args.locale}.ts`);
  await writeFileWithDirs(
    entry,
    [`import dictionary from ${quotedPath(args.file)};`, "export default dictionary;", ""].join(
      "\n",
    ),
  );
  const outDir = join(args.workDir, "internal", `messages-discovery-${args.locale}`);
  await args.buildBundle(entry, outDir, args.alias);
  const loaded: unknown = await import(
    `${pathToFileURL(join(outDir, `entry-messages-${args.locale}.js`)).href}?t=${crypto.randomUUID()}`
  );
  if (!isRecord(loaded) || !("default" in loaded)) {
    throw new Error(`kamski i18n: messages file for ${args.locale} must default-export an object`);
  }
  return loaded.default;
}

export async function collectDictionaries(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  buildBundle: ContentBundleBuilder;
  config: ResolvedI18nConfig;
}): Promise<MessageDictionaries> {
  const loaded = await Promise.all(
    args.config.locales.map(async (locale) => {
      const candidates = [".ts", ".js", ".json"].map((extension) =>
        join(args.root, args.config.messagesDir, `${locale}${extension}`),
      );
      const found = candidates.filter((candidate) => existsSync(candidate));
      if (found.length === 0) {
        throw new Error(
          `kamski i18n: missing messages file for locale ${locale}: expected ${args.config.messagesDir}/${locale}.ts (or .js / .json)`,
        );
      }
      if (found.length > 1) {
        throw new Error(
          `kamski i18n: multiple messages files for locale ${locale}: ${found.join(", ")}`,
        );
      }
      const value = await loadDictionaryFile({
        alias: args.alias,
        buildBundle: args.buildBundle,
        file: String(found[0]),
        locale,
        root: args.root,
        workDir: args.workDir,
      });
      return [locale, assertMessageDictionary(locale, value)] as const;
    }),
  );
  return Object.fromEntries(loaded);
}

export interface GeneratedValidationMessages {
  defaultLocale: string;
  messageFormat: "simple" | "icu";
  messages: Record<string, Record<string, string>>;
}

export function validationMessagesFromDictionaries(args: {
  config: ResolvedI18nConfig;
  dictionaries: MessageDictionaries;
}): GeneratedValidationMessages | undefined {
  const messages: Record<string, Record<string, string>> = {};
  for (const locale of args.config.locales) {
    const dictionary = args.dictionaries[locale] ?? {},
      entries: Record<string, string> = {};
    const overrides = Object.entries(dictionary).filter(([key]) => key.startsWith("validation."));
    for (const [key, value] of overrides) {
      const code = key.slice("validation.".length);
      if (!Object.hasOwn(validationMessageTemplates, code)) {
        throw new Error(
          `kamski i18n: message ${JSON.stringify(key)} for locale ${locale} names an unknown validation code: the code after "validation." is one of ${Object.keys(validationMessageTemplates).toSorted().join(", ")}`,
        );
      }
      entries[code] = value;
    }
    if (Object.keys(entries).length > 0) {
      messages[locale] = entries;
    }
  }
  return Object.keys(messages).length === 0
    ? undefined
    : {
        defaultLocale: args.config.defaultLocale,
        messageFormat: args.config.messageFormat,
        messages,
      };
}

export interface GeneratedPageMessages {
  defaultLocale: string;
  messages: Record<string, Record<string, string>>;
}

const PAGE_MESSAGE_KEYS = ["loadFailed", "loading", "notFound", "retry"] as const;

export function pageMessagesFromDictionaries(args: {
  config: ResolvedI18nConfig;
  dictionaries: MessageDictionaries;
}): GeneratedPageMessages | undefined {
  const messages: Record<string, Record<string, string>> = {};
  for (const locale of args.config.locales) {
    const dictionary = args.dictionaries[locale] ?? {},
      entries: Record<string, string> = {};
    const overrides = Object.entries(dictionary).filter(([key]) => key.startsWith("page."));
    for (const [key, value] of overrides) {
      const name = key.slice("page.".length);
      if (!(PAGE_MESSAGE_KEYS as readonly string[]).includes(name)) {
        throw new Error(
          `kamski i18n: message ${JSON.stringify(key)} for locale ${locale} names an unknown page message: the name after "page." is one of ${PAGE_MESSAGE_KEYS.join(", ")}`,
        );
      }
      entries[name] = value;
    }
    if (Object.keys(entries).length > 0) {
      messages[locale] = entries;
    }
  }
  return Object.keys(messages).length === 0
    ? undefined
    : { defaultLocale: args.config.defaultLocale, messages };
}

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".md"]);

export async function unusedMessageNotes(args: {
  root: string;
  config: KamskiConfig;
  dictionaries: MessageDictionaries;
}): Promise<string[]> {
  const { i18n } = args.config;
  if (i18n === undefined) {
    return [];
  }
  const keys = Object.keys(args.dictionaries[i18n.defaultLocale] ?? {});
  if (keys.length === 0) {
    return [];
  }
  const files = await scanFiles(args.root);
  const readable = files.filter((file) => {
    const segments = file.split("/");
    return (
      !segments.some(
        (segment) =>
          segment.startsWith(".") || segment === "node_modules" || segment === "coverage",
      ) &&
      !file.startsWith(`${i18n.messagesDir}/`) &&
      !file.startsWith(`${args.config.outDir}/`) &&
      !file.startsWith("test/") &&
      SOURCE_EXTENSIONS.has(file.slice(file.lastIndexOf(".")))
    );
  });
  const sources = await Promise.all(
    readable.map(async (file) => {
      const source = await readFile(join(args.root, file), "utf8");
      return source;
    }),
  );
  const joined = sources.join("\n");
  return keys
    .filter((key) => !key.startsWith("validation.") && !key.startsWith("page."))
    .filter(
      (key) =>
        !joined.includes(JSON.stringify(key)) &&
        !joined.includes(`'${key}'`) &&
        !joined.includes(`\`${key}\``),
    )
    .toSorted()
    .map((key) => `kamski i18n: message ${JSON.stringify(key)} is defined but never used`);
}

export async function generateI18nModule(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  buildBundle: ContentBundleBuilder;
  config: KamskiConfig;
}): Promise<{
  notes: string[];
  pageMessages?: GeneratedPageMessages;
  validationMessages?: GeneratedValidationMessages;
}> {
  const target = join(args.workDir, "i18n.ts");
  if (args.config.i18n === undefined) {
    await writeFileWithDirs(target, emptyI18nModuleSource());
    return { notes: [] };
  }
  const dictionaries = await collectDictionaries({
    alias: args.alias,
    buildBundle: args.buildBundle,
    config: args.config.i18n,
    root: args.root,
    workDir: args.workDir,
  });
  const notes = [
    ...checkDictionaries({ config: args.config.i18n, dictionaries }),
    ...(await unusedMessageNotes({ config: args.config, dictionaries, root: args.root })),
  ];
  await writeFileWithDirs(target, i18nModuleSource({ config: args.config.i18n, dictionaries }));
  const validationMessages = validationMessagesFromDictionaries({
      config: args.config.i18n,
      dictionaries,
    }),
    pageMessages = pageMessagesFromDictionaries({
      config: args.config.i18n,
      dictionaries,
    });
  return {
    notes,
    ...(pageMessages === undefined ? {} : { pageMessages }),
    ...(validationMessages === undefined ? {} : { validationMessages }),
  };
}

import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { pageMessageKeys } from "@kamski-js/frontend/internal/build";
import {
  assertMessageDictionary,
  checkDictionaries,
  validateI18nConfig,
  type ResolvedI18nConfig,
} from "@kamski-js/i18n";
import { validationMessageTemplates } from "@kamski-js/validation";
import { isRecord, toPosix } from "./shared.ts";

export type Dictionaries = Record<string, Record<string, string>>;

export interface ValidationMessages {
  defaultLocale: string;
  messageFormat: "icu" | "simple";
  messages: Record<string, Record<string, string>>;
}

export interface PageMessages {
  defaultLocale: string;
  messages: Record<string, Record<string, string>>;
}

function extractPrefixed(args: {
  config: ResolvedI18nConfig;
  dictionaries: Dictionaries;
  known: readonly string[];
  label: string;
  prefix: string;
}): Record<string, Record<string, string>> | undefined {
  const messages: Record<string, Record<string, string>> = {};
  for (const locale of args.config.locales) {
    const dictionary = args.dictionaries[locale] ?? {};
    for (const [key, message] of Object.entries(dictionary)) {
      if (!key.startsWith(args.prefix)) {
        continue;
      }
      const name = key.slice(args.prefix.length);
      if (!args.known.includes(name)) {
        throw new Error(
          `kamski i18n: unknown ${args.label} "${name}" in the ${locale} dictionary: known ${args.label}s are ${args.known.join(", ")}`,
        );
      }
      messages[locale] = { ...messages[locale], [name]: message };
    }
  }
  return Object.keys(messages).length === 0 ? undefined : messages;
}

export function validationMessagesFromDictionaries(args: {
  config: ResolvedI18nConfig;
  dictionaries: Dictionaries;
}): ValidationMessages | undefined {
  const messages = extractPrefixed({
    config: args.config,
    dictionaries: args.dictionaries,
    known: Object.keys(validationMessageTemplates),
    label: "validation code",
    prefix: "validation.",
  });
  if (messages === undefined) {
    return undefined;
  }
  return {
    defaultLocale: args.config.defaultLocale,
    messageFormat: args.config.messageFormat,
    messages,
  };
}

export function pageMessagesFromDictionaries(args: {
  config: ResolvedI18nConfig;
  dictionaries: Dictionaries;
}): PageMessages | undefined {
  const messages = extractPrefixed({
    config: args.config,
    dictionaries: args.dictionaries,
    known: pageMessageKeys,
    label: "page message",
    prefix: "page.",
  });
  if (messages === undefined) {
    return undefined;
  }
  return { defaultLocale: args.config.defaultLocale, messages };
}

export async function collectDictionaries(args: {
  buildBundle(entry: string, outDir: string): Promise<unknown>;
  config: ResolvedI18nConfig;
  root: string;
  workDir: string;
}): Promise<Dictionaries> {
  const { config, root, workDir } = args;
  const messagesDir = join(root, config.messagesDir);
  const dictionaries: Dictionaries = {};
  for (const locale of config.locales) {
    const candidates = [`${locale}.ts`, `${locale}.json`].filter((name) =>
      existsSync(join(messagesDir, name)),
    );
    if (candidates.length === 0) {
      throw new Error(
        `kamski i18n: missing messages file for locale ${locale}: add ${config.messagesDir}/${locale}.ts or ${config.messagesDir}/${locale}.json`,
      );
    }
    if (candidates.length > 1) {
      throw new Error(
        `kamski i18n: multiple messages files for locale ${locale}: keep one of ${candidates.join(", ")}`,
      );
    }
    const fileName = candidates[0] as string;
    const file = join(messagesDir, fileName);
    if (fileName.endsWith(".json")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await readFile(file, "utf8")) as unknown;
      } catch (error) {
        throw new Error(`kamski i18n: ${config.messagesDir}/${fileName} is not valid JSON`, {
          cause: error,
        });
      }
      dictionaries[locale] = { ...assertMessageDictionary(locale, parsed) };
      continue;
    }
    const outDir = join(workDir, "internal", `messages-${locale}`);
    await mkdir(outDir, { recursive: true });
    const entry = join(outDir, `entry-messages-${locale}.ts`);
    await writeFile(
      entry,
      `import dictionary from ${JSON.stringify(toPosix(file))};\nexport default dictionary;\n`,
    );
    await args.buildBundle(entry, outDir);
    const bundled = join(outDir, `entry-messages-${locale}.js`);
    const module = (await import(
      `${pathToFileURL(bundled).href}?t=${Date.now()}-${Math.random()}`
    )) as unknown;
    if (!isRecord(module) || !isRecord(module.default)) {
      throw new Error(
        `kamski i18n: ${config.messagesDir}/${fileName} must default-export an object of message strings`,
      );
    }
    dictionaries[locale] = { ...assertMessageDictionary(locale, module.default) };
  }
  return dictionaries;
}

export function i18nModuleSource(args: {
  config: ResolvedI18nConfig;
  dictionaries: Dictionaries;
}): string {
  const { config, dictionaries } = args;
  const defaultDictionary = dictionaries[config.defaultLocale] ?? {};
  const keys = Object.keys(defaultDictionary).filter(
    (key) => !key.startsWith("validation.") && !key.startsWith("page."),
  );
  const localeType = config.locales.map((locale) => JSON.stringify(locale)).join(" | ");
  const keyType = keys.length === 0 ? "never" : keys.map((key) => JSON.stringify(key)).join(" | ");
  return [
    "// Messages generated by kamski build. Do not edit by hand.",
    'import { createFormatters, createTranslator, localizePath, splitLocalePath, type LocaleFormatters, type MessageValues, type ResolvedI18nConfig } from "@kamski-js/i18n";',
    `export type Locale = ${localeType};`,
    `export type MessageKey = ${keyType};`,
    `export const locales: readonly Locale[] = ${JSON.stringify(config.locales)};`,
    `export const defaultLocale: Locale = ${JSON.stringify(config.defaultLocale)};`,
    `export const i18nConfig: ResolvedI18nConfig = ${JSON.stringify(config)};`,
    "const config = i18nConfig;",
    `const dictionaries = ${JSON.stringify(dictionaries)};`,
    "const translator = createTranslator({ config, dictionaries });",
    "export function t(locale: Locale, key: MessageKey, values?: MessageValues): string {",
    "  return translator.t(locale, key, values);",
    "}",
    "export function hasMessage(locale: Locale, key: MessageKey): boolean {",
    "  return translator.has(locale, key);",
    "}",
    "export function formatters(locale: Locale): LocaleFormatters {",
    "  return createFormatters(locale);",
    "}",
    "export function localizedPath(path: string, locale: Locale): string {",
    "  return localizePath(path, locale, config);",
    "}",
    "export function unlocalizedPath(pathname: string): string {",
    "  const split = splitLocalePath(pathname, config);",
    "  return split === null ? pathname : split.path;",
    "}",
    "export function localeFromPath(pathname: string): Locale | null {",
    "  const split = splitLocalePath(pathname, config);",
    "  return split === null ? null : (locales.find((locale) => locale === split.locale) ?? null);",
    "}",
    "",
  ].join("\n");
}

const SKIP_DIRS = new Set([
  ".git",
  ".kamski",
  "coverage",
  "dist",
  "node_modules",
  "public",
  "test",
]);

async function sourceTexts(root: string, messagesDir: string): Promise<string> {
  const texts: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      const relativePath = toPosix(relative(root, path));
      if (entry.isDirectory()) {
        if (
          !SKIP_DIRS.has(entry.name) &&
          !entry.name.startsWith(".") &&
          relativePath !== messagesDir
        ) {
          await walk(path);
        }
      } else if (/\.(?:ts|tsx|js|jsx|md)$/u.test(entry.name) && !entry.name.includes(".test.")) {
        texts.push(await readFile(path, "utf8"));
      }
    }
  };
  await walk(root);
  return texts.join("\n");
}

export async function unusedMessageNotes(args: {
  config: ResolvedKamskiConfig;
  dictionaries: Dictionaries;
  root: string;
}): Promise<string[]> {
  const { i18n } = args.config;
  if (i18n === undefined) {
    return [];
  }
  const defaultDictionary = args.dictionaries[i18n.defaultLocale] ?? {};
  const keys = Object.keys(defaultDictionary).filter(
    (key) => !key.startsWith("validation.") && !key.startsWith("page."),
  );
  if (keys.length === 0) {
    return [];
  }
  const text = await sourceTexts(args.root, i18n.messagesDir);
  return keys
    .filter(
      (key) =>
        !text.includes(JSON.stringify(key)) &&
        !text.includes(`'${key}'`) &&
        !text.includes(`\`${key}\``),
    )
    .map((key) => `kamski i18n: message ${JSON.stringify(key)} is defined but never used`);
}

export interface GenerateI18nResult {
  config: ResolvedI18nConfig;
  dictionaries: Dictionaries;
  notes: string[];
  pageMessages: PageMessages | undefined;
  validationMessages: ValidationMessages | undefined;
}

export async function generateI18nModule(args: {
  buildBundle(entry: string, outDir: string): Promise<unknown>;
  config: ResolvedKamskiConfig;
  root: string;
  workDir: string;
}): Promise<GenerateI18nResult> {
  const { config, root, workDir } = args;
  await mkdir(workDir, { recursive: true });
  if (config.i18n === undefined) {
    const emptyConfig = validateI18nConfig({ locales: [config.lang] }, config.lang);
    const dictionaries: Dictionaries = { [config.lang]: {} };
    await writeFile(
      join(workDir, "i18n.ts"),
      i18nModuleSource({ config: emptyConfig, dictionaries }),
    );
    return {
      config: emptyConfig,
      dictionaries,
      notes: [],
      pageMessages: undefined,
      validationMessages: undefined,
    };
  }
  const dictionaries = await collectDictionaries({
    buildBundle: async (entry: string, outDir: string) => args.buildBundle(entry, outDir),
    config: config.i18n,
    root,
    workDir,
  });
  if (config.i18n.missingTranslation === "error") {
    const fallback = dictionaries[config.i18n.defaultLocale] as Record<string, string>;
    for (const locale of config.i18n.locales) {
      if (locale === config.i18n.defaultLocale) {
        continue;
      }
      for (const key of Object.keys(fallback)) {
        if (key.startsWith("validation.") || key.startsWith("page.")) {
          continue;
        }
        if (dictionaries[locale]?.[key] === undefined) {
          throw new Error(
            `kamski i18n: missing translation ${JSON.stringify(key)} for locale ${locale}`,
          );
        }
      }
    }
  }
  const notes = checkDictionaries({
    config: config.i18n,
    dictionaries,
  });
  const validationMessages = validationMessagesFromDictionaries({
    config: config.i18n,
    dictionaries,
  });
  const pageMessages = pageMessagesFromDictionaries({
    config: config.i18n,
    dictionaries,
  });
  await writeFile(
    join(workDir, "i18n.ts"),
    i18nModuleSource({ config: config.i18n, dictionaries }),
  );
  notes.push(...(await unusedMessageNotes({ config, dictionaries, root })));
  return { config: config.i18n, dictionaries, notes, pageMessages, validationMessages };
}

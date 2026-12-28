export interface I18nConfig {
  readonly defaultLocale?: string;
  readonly locales: readonly string[];
  readonly prefixDefaultLocale?: boolean;
  readonly missingTranslation?: "error" | "fallback";
  readonly messageFormat?: "simple" | "icu";
  readonly missingContent?: "notFound" | "fallback";
  readonly messagesDir?: string;
}

export interface ResolvedI18nConfig {
  readonly defaultLocale: string;
  readonly locales: string[];
  readonly prefixDefaultLocale: boolean;
  readonly missingTranslation: "error" | "fallback";
  readonly messageFormat: "simple" | "icu";
  readonly missingContent: "notFound" | "fallback";
  readonly messagesDir: string;
}

export interface LocalePathConfig {
  readonly defaultLocale: string;
  readonly locales: readonly string[];
  readonly prefixDefaultLocale: boolean;
}

export interface LocaleAlternate {
  readonly locale: string;
  readonly path: string;
}

export interface LocaleAlternateHref {
  readonly locale: string;
  readonly href: string;
}

const LANGUAGE = /^[A-Za-z]{2,3}$/u;
const SCRIPT = /^[A-Za-z]{4}$/u;
const REGION = /^(?:[A-Za-z]{2}|\d{3})$/u;
const VARIANT = /^(?:[A-Za-z][0-9A-Za-z]{4,7}|\d[0-9A-Za-z]{3})$/u;
const KNOWN_KEYS = [
  "defaultLocale",
  "locales",
  "prefixDefaultLocale",
  "missingTranslation",
  "messageFormat",
  "missingContent",
  "messagesDir",
];
const RESERVED_DIRS = new Set([".git", ".kamski", "node_modules"]);

export function canonicalLocaleTag(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const dash = value.indexOf("-");
  const language = dash === -1 ? value : value.slice(0, dash);
  const parts = dash === -1 ? [] : value.slice(dash + 1).split("-");
  if (!LANGUAGE.test(language) || language.toLowerCase() === "und") {
    return null;
  }
  const canonical = [language.toLowerCase()];
  let index = 0;
  const script = parts[index];
  if (script !== undefined && SCRIPT.test(script)) {
    canonical.push(script.charAt(0).toUpperCase() + script.slice(1).toLowerCase());
    index += 1;
  }
  const region = parts[index];
  if (region !== undefined && REGION.test(region)) {
    canonical.push(region.toUpperCase());
    index += 1;
  }
  const variants = new Set<string>();
  for (const subtag of parts.slice(index)) {
    const variant = subtag.toLowerCase();
    if (!VARIANT.test(variant) || variants.has(variant)) {
      return null;
    }
    variants.add(variant);
    canonical.push(variant);
  }
  return canonical.join("-");
}

function configError(message: string): Error {
  return new Error(`kamski config: ${message}`);
}

function configTypeError(message: string): TypeError {
  return new TypeError(`kamski config: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function tagError(subject: string, value: unknown): Error {
  const message = `${subject} must be a BCP 47 language tag such as "ja" or "ja-JP": ${JSON.stringify(value)}`;
  return typeof value === "string" ? configError(message) : configTypeError(message);
}

function enumValue<T extends string>(args: {
  subject: string;
  value: unknown;
  allowed: readonly T[];
  fallback: T;
}): T {
  const { allowed, fallback, subject, value } = args;
  if (value === undefined) {
    return fallback;
  }
  const found = allowed.find((entry) => entry === value);
  if (found !== undefined) {
    return found;
  }
  const message = `${subject} must be one of ${allowed.map((entry) => JSON.stringify(entry)).join(", ")}: ${JSON.stringify(value)}`;
  throw typeof value === "string" ? configError(message) : configTypeError(message);
}

function messagesDirValue(value: unknown): string {
  if (value === undefined) {
    return "messages";
  }
  if (typeof value !== "string") {
    throw configTypeError("i18n.messagesDir must be a non-empty string");
  }
  if (value === "") {
    throw configError("i18n.messagesDir must be a non-empty string");
  }
  if (value.startsWith("/") || value.includes("\\") || /^[A-Za-z]:/u.test(value)) {
    throw configError(
      `i18n.messagesDir must be a relative path inside the app: ${JSON.stringify(value)}`,
    );
  }
  let normalized = value;
  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  while (normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  if (normalized === "") {
    throw configError(`i18n.messagesDir must not be empty: ${JSON.stringify(value)}`);
  }
  const segments = normalized.split("/");
  if (segments.includes("..")) {
    throw configError(`i18n.messagesDir must not contain "..": ${JSON.stringify(value)}`);
  }
  for (const reserved of RESERVED_DIRS) {
    if (normalized === reserved || normalized.startsWith(`${reserved}/`)) {
      throw configError(
        `i18n.messagesDir must not be inside ${reserved}: ${JSON.stringify(value)}`,
      );
    }
  }
  return normalized;
}

function localesValue(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw configTypeError("i18n.locales must be a non-empty array of BCP 47 language tags");
  }
  if (value.length === 0) {
    throw configError("i18n.locales must be a non-empty array of BCP 47 language tags");
  }
  const locales: string[] = [];
  for (const entry of value) {
    const canonical = canonicalLocaleTag(entry);
    if (canonical === null) {
      throw tagError("i18n.locales entry", entry);
    }
    if (locales.includes(canonical)) {
      throw configError(
        `i18n.locales contains duplicate locale ${JSON.stringify(canonical)} after canonicalization`,
      );
    }
    locales.push(canonical);
  }
  return locales;
}

export function validateI18nConfig(input: unknown, lang: unknown): ResolvedI18nConfig {
  if (!isRecord(input)) {
    throw configTypeError("i18n must be an object");
  }
  for (const key of Object.keys(input)) {
    if (!KNOWN_KEYS.includes(key)) {
      throw configError(
        `unknown key ${JSON.stringify(`i18n.${key}`)}: known keys are ${KNOWN_KEYS.join(", ")}`,
      );
    }
  }
  const locales = localesValue(input.locales);
  const defaultLocale = canonicalLocaleTag(lang);
  if (defaultLocale === null) {
    throw tagError("lang", lang);
  }
  if (input.defaultLocale !== undefined) {
    const declared = canonicalLocaleTag(input.defaultLocale);
    if (declared === null) {
      throw tagError("i18n.defaultLocale", input.defaultLocale);
    }
    if (declared !== defaultLocale) {
      throw configError(
        `i18n.defaultLocale must match lang: i18n.defaultLocale is ${declared} and lang is ${defaultLocale}`,
      );
    }
  }
  if (!locales.includes(defaultLocale)) {
    throw configError(
      `lang ${defaultLocale} is the default locale and must be one of i18n.locales: ${locales.join(", ")}`,
    );
  }
  const prefix = input.prefixDefaultLocale;
  if (prefix !== undefined && typeof prefix !== "boolean") {
    throw configTypeError("i18n.prefixDefaultLocale must be a boolean");
  }
  return {
    defaultLocale,
    locales,
    messageFormat: enumValue({
      allowed: ["simple", "icu"],
      fallback: "simple",
      subject: "i18n.messageFormat",
      value: input.messageFormat,
    }),
    messagesDir: messagesDirValue(input.messagesDir),
    missingContent: enumValue({
      allowed: ["notFound", "fallback"],
      fallback: "notFound",
      subject: "i18n.missingContent",
      value: input.missingContent,
    }),
    missingTranslation: enumValue({
      allowed: ["error", "fallback"],
      fallback: "error",
      subject: "i18n.missingTranslation",
      value: input.missingTranslation,
    }),
    prefixDefaultLocale: prefix ?? false,
  };
}

export function unknownLocaleError(locale: string, config: LocalePathConfig): Error {
  return new Error(
    `kamski i18n: unknown locale ${JSON.stringify(locale)} (declared locales: ${config.locales.join(", ")})`,
  );
}

export function localePrefix(locale: string, config: LocalePathConfig): string {
  if (!config.locales.includes(locale)) {
    throw unknownLocaleError(locale, config);
  }
  return locale === config.defaultLocale && !config.prefixDefaultLocale ? "" : `/${locale}`;
}

export function localizePath(path: string, locale: string, config: LocalePathConfig): string {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new Error(
      `kamski i18n: path must be an absolute path such as "/articles": ${JSON.stringify(path)}`,
    );
  }
  const prefix = localePrefix(locale, config);
  if (prefix === "") {
    return path;
  }
  return path === "/" ? prefix : `${prefix}${path}`;
}

export function splitLocalePath(
  path: string,
  config: LocalePathConfig,
): { locale: string; path: string } | null {
  for (const locale of config.locales.filter(
    (entry) => entry !== config.defaultLocale || config.prefixDefaultLocale,
  )) {
    if (path === `/${locale}`) {
      return { locale, path: "/" };
    }
    if (path.startsWith(`/${locale}/`)) {
      return { locale, path: path.slice(locale.length + 1) };
    }
  }
  if (config.prefixDefaultLocale) {
    return null;
  }
  const canonical = canonicalLocaleTag(path.split("/")[1]);
  if (canonical !== null && config.locales.includes(canonical)) {
    return null;
  }
  return { locale: config.defaultLocale, path };
}

export function alternatesForPath(
  path: string,
  config: LocalePathConfig,
  available?: readonly string[],
): LocaleAlternate[] {
  const locales = available ?? config.locales;
  return locales.map((locale) => ({ locale, path: localizePath(path, locale, config) }));
}

export function alternateHrefs(
  alternates: readonly LocaleAlternate[] | undefined,
  site: string | undefined,
  defaultLocale: string | undefined,
): {
  alternates: LocaleAlternateHref[] | undefined;
  defaultAlternateHref: string | undefined;
} {
  if (alternates === undefined || alternates.length === 0) {
    return { alternates: undefined, defaultAlternateHref: undefined };
  }
  const hrefs = alternates.map((alternate) => ({
    href: site === undefined ? alternate.path : `${site}${alternate.path}`,
    locale: alternate.locale,
  }));
  const fallback = hrefs.find((alternate) => alternate.locale === defaultLocale);
  return { alternates: hrefs, defaultAlternateHref: fallback?.href };
}

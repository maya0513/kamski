import { isRecord } from "@kamski-js/core/internal";

export type MissingTranslationPolicy = "error" | "fallback";
export type MessageFormatKind = "simple" | "icu";
export type MissingContentPolicy = "notFound" | "fallback";

export interface I18nConfig {
  locales: string[];
  prefixDefaultLocale?: boolean;
  missingTranslation?: MissingTranslationPolicy;
  messageFormat?: MessageFormatKind;
  missingContent?: MissingContentPolicy;
  messagesDir?: string;
}

export interface ResolvedI18nConfig {
  locales: string[];
  defaultLocale: string;
  prefixDefaultLocale: boolean;
  missingTranslation: MissingTranslationPolicy;
  messageFormat: MessageFormatKind;
  missingContent: MissingContentPolicy;
  messagesDir: string;
}

const I18N_KEYS = new Set([
  "defaultLocale",
  "locales",
  "prefixDefaultLocale",
  "missingTranslation",
  "messageFormat",
  "missingContent",
  "messagesDir",
]);

const LOCALE_SHAPE =
  /^[A-Za-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|[0-9]{3}))?(?:-(?:[A-Za-z0-9]{5,8}|[0-9][A-Za-z0-9]{3}))*$/u;

function parseLocale(value: string): Intl.Locale | null {
  try {
    return new Intl.Locale(value);
  } catch {
    return null;
  }
}

export function canonicalLocaleTag(value: unknown): string | null {
  if (typeof value !== "string" || !LOCALE_SHAPE.test(value)) {
    return null;
  }
  const locale = parseLocale(value);
  if (locale === null) {
    return null;
  }
  if (value.split("-")[0]?.toLowerCase() === "und") {
    return null;
  }
  return locale.toString();
}

function assertLocaleTag(label: string, value: unknown): string {
  const canonical = canonicalLocaleTag(value);
  if (canonical === null) {
    throw new Error(
      `kamski config: ${label} must be a BCP 47 language tag such as "ja" or "ja-JP": ${JSON.stringify(value)}`,
    );
  }
  return canonical;
}

function normalizeMessagesDir(value: unknown): string {
  if (value === undefined) {
    return "messages";
  }
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("kamski config: i18n.messagesDir must be a non-empty string");
  }
  if (value.startsWith("/") || value.includes("\\") || /^[A-Za-z]:/u.test(value)) {
    throw new Error(`kamski config: i18n.messagesDir must be a relative path: ${value}`);
  }
  if (value.split("/").includes("..")) {
    throw new Error(`kamski config: i18n.messagesDir must not contain ".." segments: ${value}`);
  }
  const normalized = value
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .join("/");
  if (normalized.length === 0) {
    throw new Error("kamski config: i18n.messagesDir must not be empty");
  }
  const first = String(normalized.split("/").shift());
  if (first === ".git" || first === ".kamski" || first === "node_modules") {
    throw new Error(`kamski config: i18n.messagesDir must not be inside ${first}: ${value}`);
  }
  return normalized;
}

function assertChoice<T extends string>(args: {
  label: string;
  value: unknown;
  choices: readonly T[];
  fallback: T;
}): T {
  const { choices, fallback, label, value } = args;
  if (value === undefined) {
    return fallback;
  }
  for (const choice of choices) {
    if (value === choice) {
      return choice;
    }
  }
  throw new Error(
    `kamski config: ${label} must be one of ${choices.map((choice) => JSON.stringify(choice)).join(", ")}: ${JSON.stringify(value)}`,
  );
}

export function validateI18nConfig(value: unknown, lang: string): ResolvedI18nConfig {
  if (!isRecord(value)) {
    throw new Error("kamski config: i18n must be an object");
  }
  for (const key of Object.keys(value)) {
    if (!I18N_KEYS.has(key)) {
      throw new Error(
        `kamski config: unknown key "i18n.${key}": known keys are ${[...I18N_KEYS].join(", ")}`,
      );
    }
  }
  if (!Array.isArray(value.locales) || value.locales.length === 0) {
    throw new Error("kamski config: i18n.locales must be a non-empty array of language tags");
  }
  const locales: string[] = [];
  for (const entry of value.locales) {
    const canonical = assertLocaleTag("i18n.locales entry", entry);
    if (locales.includes(canonical)) {
      throw new Error(`kamski config: i18n.locales contains a duplicate: ${canonical}`);
    }
    locales.push(canonical);
  }
  const defaultLocale = assertLocaleTag("lang", lang);
  if (
    value.defaultLocale !== undefined &&
    assertLocaleTag("i18n.defaultLocale", value.defaultLocale) !== defaultLocale
  ) {
    throw new Error(
      `kamski config: i18n.defaultLocale must match lang (${defaultLocale}); declare the default locale with lang`,
    );
  }
  if (!locales.includes(defaultLocale)) {
    throw new Error(
      `kamski config: lang ${defaultLocale} is the default locale and must be one of i18n.locales: ${locales.join(", ")}`,
    );
  }
  if (value.prefixDefaultLocale !== undefined && typeof value.prefixDefaultLocale !== "boolean") {
    throw new Error("kamski config: i18n.prefixDefaultLocale must be a boolean");
  }
  return {
    defaultLocale,
    locales,
    messageFormat: assertChoice({
      choices: ["simple", "icu"],
      fallback: "simple",
      label: "i18n.messageFormat",
      value: value.messageFormat,
    }),
    messagesDir: normalizeMessagesDir(value.messagesDir),
    missingContent: assertChoice({
      choices: ["notFound", "fallback"],
      fallback: "notFound",
      label: "i18n.missingContent",
      value: value.missingContent,
    }),
    missingTranslation: assertChoice({
      choices: ["error", "fallback"],
      fallback: "error",
      label: "i18n.missingTranslation",
      value: value.missingTranslation,
    }),
    prefixDefaultLocale: value.prefixDefaultLocale ?? false,
  };
}

export function localePrefix(locale: string, config: ResolvedI18nConfig): string {
  return locale === config.defaultLocale && !config.prefixDefaultLocale ? "" : `/${locale}`;
}

export function localizePath(path: string, locale: string, config: ResolvedI18nConfig): string {
  if (!config.locales.includes(locale)) {
    throw new Error(
      `kamski i18n: unknown locale ${JSON.stringify(locale)} (declared locales: ${config.locales.join(", ")})`,
    );
  }
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new Error(`kamski i18n: path must be an absolute path: ${JSON.stringify(path)}`);
  }
  const prefix = localePrefix(locale, config);
  if (prefix === "") {
    return path;
  }
  return path === "/" ? prefix : `${prefix}${path}`;
}

export interface LocalePath {
  locale: string;
  path: string;
}

export function splitLocalePath(pathname: string, config: ResolvedI18nConfig): LocalePath | null {
  const segments = pathname.split("/").filter((segment) => segment !== "");
  const [first] = segments;
  const matched =
    first === undefined
      ? undefined
      : config.locales.find((locale) => locale.toLowerCase() === first.toLowerCase());
  if (matched !== undefined) {
    if (first !== matched) {
      return null;
    }
    if (matched === config.defaultLocale && !config.prefixDefaultLocale) {
      return null;
    }
    const rest = segments.slice(1);
    return { locale: matched, path: rest.length === 0 ? "/" : `/${rest.join("/")}` };
  }
  if (config.prefixDefaultLocale) {
    return null;
  }
  return { locale: config.defaultLocale, path: pathname };
}

export interface LocaleAlternate {
  locale: string;
  path: string;
}

export function alternatesForPath(
  path: string,
  config: ResolvedI18nConfig,
  available?: readonly string[],
): LocaleAlternate[] {
  return config.locales
    .filter((locale) => available === undefined || available.includes(locale))
    .map((locale) => ({ locale, path: localizePath(path, locale, config) }));
}

export function alternateHrefs(
  alternates: readonly LocaleAlternate[] | undefined,
  site: string | undefined,
  defaultLocale: string | undefined,
): {
  alternates: { locale: string; href: string }[] | undefined;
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

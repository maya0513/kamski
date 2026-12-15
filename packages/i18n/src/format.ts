export interface LocaleFormatters {
  date(value: Date | number, options?: Intl.DateTimeFormatOptions): string;
  number(value: number, options?: Intl.NumberFormatOptions): string;
  currency(value: number, currency: string, options?: Intl.NumberFormatOptions): string;
  percent(value: number, options?: Intl.NumberFormatOptions): string;
  relativeTime(
    value: number,
    unit: Intl.RelativeTimeFormatUnit,
    options?: Intl.RelativeTimeFormatOptions,
  ): string;
  list(values: readonly string[], options?: Intl.ListFormatOptions): string;
}

const FORMATTER_CACHE_LIMIT = 64;

const dateCache = new Map<string, Intl.DateTimeFormat>();
const numberCache = new Map<string, Intl.NumberFormat>();
const pluralCache = new Map<string, Intl.PluralRules>();
const relativeCache = new Map<string, Intl.RelativeTimeFormat>();
const listCache = new Map<string, Intl.ListFormat>();

function optionsKey(options: object | undefined): string | null {
  if (options === undefined) {
    return "";
  }
  const entries: [string, unknown][] = [];
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) {
      if (
        (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") ||
        (typeof value === "number" && !Number.isFinite(value))
      ) {
        return null;
      }
      entries.push([key, value]);
    }
  }
  if (entries.length === 0) {
    return "";
  }
  if (entries.length === 1) {
    return JSON.stringify(entries[0]);
  }
  entries.sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}

function cachedFormatter<T>(args: {
  cache: Map<string, T>;
  create(): T;
  locale: string;
  options: object | undefined;
}): T {
  const key = optionsKey(args.options);
  if (key === null) {
    return args.create();
  }
  const cacheKey = `${args.locale}\0${key}`,
    hit = args.cache.get(cacheKey);
  if (hit !== undefined) {
    return hit;
  }
  const formatter = args.create();
  if (args.cache.size >= FORMATTER_CACHE_LIMIT) {
    args.cache.delete(String(args.cache.keys().next().value));
  }
  args.cache.set(cacheKey, formatter);
  return formatter;
}

export function dateFormatter(
  locale: string,
  options?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  return cachedFormatter({
    cache: dateCache,
    create: () => new Intl.DateTimeFormat(locale, options),
    locale,
    options,
  });
}

export function numberFormatter(
  locale: string,
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  return cachedFormatter({
    cache: numberCache,
    create: () => new Intl.NumberFormat(locale, options),
    locale,
    options,
  });
}

export function pluralRules(locale: string, options: Intl.PluralRulesOptions): Intl.PluralRules {
  return cachedFormatter({
    cache: pluralCache,
    create: () => new Intl.PluralRules(locale, options),
    locale,
    options,
  });
}

export function formatDate(
  locale: string,
  value: Date | number,
  options?: Intl.DateTimeFormatOptions,
): string {
  return dateFormatter(locale, options).format(value);
}

export function formatNumber(
  locale: string,
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  return numberFormatter(locale, options).format(value);
}

export function formatCurrency(
  locale: string,
  value: number,
  options: Intl.NumberFormatOptions & { currency: string },
): string {
  return numberFormatter(locale, { ...options, style: "currency" }).format(value);
}

export function formatPercent(
  locale: string,
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  return numberFormatter(locale, { ...options, style: "percent" }).format(value);
}

export function formatRelativeTime(
  locale: string,
  value: number,
  options: Intl.RelativeTimeFormatOptions & { unit: Intl.RelativeTimeFormatUnit },
): string {
  const { unit, ...rest } = options;
  return cachedFormatter({
    cache: relativeCache,
    create: () => new Intl.RelativeTimeFormat(locale, rest),
    locale,
    options: rest,
  }).format(value, unit);
}

export function formatList(
  locale: string,
  values: readonly string[],
  options?: Intl.ListFormatOptions,
): string {
  return cachedFormatter({
    cache: listCache,
    create: () => new Intl.ListFormat(locale, options),
    locale,
    options,
  }).format(values);
}

export function createFormatters(locale: string): LocaleFormatters {
  return {
    currency: (value, currency, options) => formatCurrency(locale, value, { ...options, currency }),
    date: (value, options) => formatDate(locale, value, options),
    list: (values, options) => formatList(locale, values, options),
    number: (value, options) => formatNumber(locale, value, options),
    percent: (value, options) => formatPercent(locale, value, options),
    relativeTime: (value, unit, options) => formatRelativeTime(locale, value, { ...options, unit }),
  };
}

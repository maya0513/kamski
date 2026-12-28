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

const MAX_CACHED_FORMATTERS = 128;
const dateCache = new Map<string, Intl.DateTimeFormat>();
const numberCache = new Map<string, Intl.NumberFormat>();
const relativeTimeCache = new Map<string, Intl.RelativeTimeFormat>();
const listCache = new Map<string, Intl.ListFormat>();

function stableOptions(options: object | undefined): string {
  if (options === undefined) {
    return "";
  }
  const entries = Object.entries(options)
    .filter(([, value]) => value !== undefined)
    .toSorted(([left], [right]) => (left < right ? -1 : 1));
  return JSON.stringify(entries);
}

function cached<T>(map: Map<string, T>, key: string, create: () => T): T {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created = create();
  if (map.size >= MAX_CACHED_FORMATTERS) {
    map.clear();
  }
  map.set(key, created);
  return created;
}

function dateFormatter(locale: string, options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return cached(
    dateCache,
    `${locale}\0${stableOptions(options)}`,
    () => new Intl.DateTimeFormat(locale, options),
  );
}

function numberFormatter(locale: string, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  return cached(
    numberCache,
    `${locale}\0${stableOptions(options)}`,
    () => new Intl.NumberFormat(locale, options),
  );
}

function relativeTimeFormatter(
  locale: string,
  options?: Intl.RelativeTimeFormatOptions,
): Intl.RelativeTimeFormat {
  return cached(
    relativeTimeCache,
    `${locale}\0${stableOptions(options)}`,
    () => new Intl.RelativeTimeFormat(locale, options),
  );
}

function listFormatter(locale: string, options?: Intl.ListFormatOptions): Intl.ListFormat {
  return cached(
    listCache,
    `${locale}\0${stableOptions(options)}`,
    () => new Intl.ListFormat(locale, options),
  );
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
  return relativeTimeFormatter(locale, rest).format(value, unit);
}

export function formatList(
  locale: string,
  values: readonly string[],
  options?: Intl.ListFormatOptions,
): string {
  return listFormatter(locale, options).format(values);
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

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

export function formatDate(
  locale: string,
  value: Date | number,
  options?: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(locale, options).format(value);
}

export function formatNumber(
  locale: string,
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

export function formatCurrency(
  locale: string,
  value: number,
  options: Intl.NumberFormatOptions & { currency: string },
): string {
  return new Intl.NumberFormat(locale, { ...options, style: "currency" }).format(value);
}

export function formatPercent(
  locale: string,
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(locale, { ...options, style: "percent" }).format(value);
}

export function formatRelativeTime(
  locale: string,
  value: number,
  options: Intl.RelativeTimeFormatOptions & { unit: Intl.RelativeTimeFormatUnit },
): string {
  const { unit, ...rest } = options;
  return new Intl.RelativeTimeFormat(locale, rest).format(value, unit);
}

export function formatList(
  locale: string,
  values: readonly string[],
  options?: Intl.ListFormatOptions,
): string {
  return new Intl.ListFormat(locale, options).format(values);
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

import type { ClientRoute } from "../routing/navigation.ts";
import { matchPattern, sortByPattern } from "../routing/router.ts";

export type { ClientRoute } from "../routing/navigation.ts";

export interface ClientI18n {
  locales: readonly string[];
  defaultLocale: string;
  prefixDefaultLocale: boolean;
}

export interface ClientRouteMatch {
  route: ClientRoute;
  params: Record<string, string>;
  locale: string;
  pathname: string;
}

export function splitClientLocale(
  pathname: string,
  lang: string,
  i18n: ClientI18n | undefined,
): { locale: string; path: string } | null {
  if (i18n === undefined) {
    return { locale: lang, path: pathname };
  }
  const segments = pathname.split("/").filter((segment) => segment !== ""),
    [first] = segments,
    matched =
      first === undefined
        ? undefined
        : i18n.locales.find((locale) => locale.toLowerCase() === first.toLowerCase());
  if (matched !== undefined) {
    if (first !== matched) {
      return null;
    }
    if (matched === i18n.defaultLocale && !i18n.prefixDefaultLocale) {
      return null;
    }
    const rest = segments.slice(1);
    return { locale: matched, path: rest.length === 0 ? "/" : `/${rest.join("/")}` };
  }
  if (i18n.prefixDefaultLocale) {
    return null;
  }
  return { locale: i18n.defaultLocale, path: pathname };
}

export function matchClientRoute(
  routes: readonly ClientRoute[],
  pathname: string,
  options: { lang: string; i18n: ClientI18n | undefined },
): ClientRouteMatch | null {
  const split = splitClientLocale(pathname, options.lang, options.i18n);
  if (split === null) {
    return null;
  }
  const sorted = sortByPattern([...routes]);
  for (const route of sorted) {
    const params = matchPattern(route.pattern, split.path);
    if (params !== null) {
      return { locale: split.locale, params, pathname: split.path, route };
    }
  }
  return null;
}

export function isSpaRoute(match: ClientRouteMatch | null): boolean {
  return match?.route.render === "client" && match.route.navigation === "spa";
}

export function sameSpaScope(a: ClientRouteMatch, b: ClientRouteMatch): boolean {
  return (
    isSpaRoute(a) && isSpaRoute(b) && a.locale === b.locale && a.route.layout === b.route.layout
  );
}

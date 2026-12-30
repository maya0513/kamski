import type { ClientRoute } from "../routing/navigation.ts";
import {
  canonicalPathname,
  matchSegments,
  parsePattern,
  splitPathname,
  type RouteParams,
} from "../routing/route-pattern.ts";
import { sortByPattern } from "../routing/router.ts";

export type { ClientRoute } from "../routing/navigation.ts";

export interface ClientI18n {
  defaultLocale: string;
  locales: readonly string[];
  prefixDefaultLocale: boolean;
}

export interface ClientRouteMatch {
  locale: string;
  params: RouteParams;
  pathname: string;
  route: ClientRoute;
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
    [first] = segments;
  if (first !== undefined && i18n.locales.includes(first)) {
    if (first === i18n.defaultLocale && !i18n.prefixDefaultLocale) {
      return null;
    }
    const rest = segments.slice(1);
    return { locale: first, path: rest.length === 0 ? "/" : `/${rest.join("/")}` };
  }
  if (i18n.prefixDefaultLocale) {
    return null;
  }
  return { locale: i18n.defaultLocale, path: pathname };
}

interface PreparedRoute {
  route: ClientRoute;
  segments: ReturnType<typeof parsePattern>;
}

const preparedTables = new WeakMap<readonly ClientRoute[], PreparedRoute[]>();

function prepare(routes: readonly ClientRoute[]): PreparedRoute[] {
  let prepared = preparedTables.get(routes);
  if (prepared === undefined) {
    prepared = sortByPattern(routes).map((route) => ({
      route,
      segments: parsePattern(route.pattern),
    }));
    preparedTables.set(routes, prepared);
  }
  return prepared;
}

export function matchClientRoute(
  routes: readonly ClientRoute[],
  pathname: string,
  options: { i18n: ClientI18n | undefined; lang: string },
): ClientRouteMatch | null {
  const split = splitClientLocale(pathname, options.lang, options.i18n);
  if (split === null) {
    return null;
  }
  const segments = splitPathname(split.path);
  for (const prepared of prepare(routes)) {
    const params = matchSegments(prepared.segments, segments);
    if (params !== null) {
      return { locale: split.locale, params, pathname: split.path, route: prepared.route };
    }
  }
  return null;
}

export function isSpaRoute(match: ClientRouteMatch | null): boolean {
  return match?.route.navigation === "spa";
}

export function sameSpaScope(a: ClientRouteMatch, b: ClientRouteMatch): boolean {
  return (
    isSpaRoute(a) && isSpaRoute(b) && a.locale === b.locale && a.route.layout === b.route.layout
  );
}

export function servedClientPathname(
  routes: readonly ClientRoute[] | undefined,
  target: ClientRouteMatch | null,
  pathname: string,
): string {
  return target === null && routes !== undefined ? pathname : canonicalPathname(pathname);
}

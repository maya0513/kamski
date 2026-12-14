import type { ClientRoute } from "../routing/navigation.ts";
import { createRouter, type Router } from "../routing/router.ts";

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
  let start = 0;
  while (start < pathname.length && pathname[start] === "/") {
    start += 1;
  }
  let end = pathname.indexOf("/", start);
  if (end === -1) {
    end = pathname.length;
  }
  const restStart = end,
    first = pathname.slice(start, end),
    firstLower = first.toLowerCase(),
    matched =
      first === "" ? undefined : i18n.locales.find((locale) => locale.toLowerCase() === firstLower);
  if (matched !== undefined && first !== matched) {
    return null;
  }
  if (matched !== undefined) {
    if (matched === i18n.defaultLocale && !i18n.prefixDefaultLocale) {
      return null;
    }
    const rest = pathname.slice(restStart);
    if (rest === "" || rest === "/") {
      return { locale: matched, path: "/" };
    }
    if (!rest.includes("//") && !rest.endsWith("/")) {
      return { locale: matched, path: rest };
    }
    const joined = rest
      .split("/")
      .filter((segment) => segment !== "")
      .join("/");
    return { locale: matched, path: joined === "" ? "/" : `/${joined}` };
  }
  if (i18n.prefixDefaultLocale) {
    return null;
  }
  return { locale: i18n.defaultLocale, path: pathname };
}

const routerByRoutes = new WeakMap<readonly ClientRoute[], Router<ClientRoute>>();

function routerFor(routes: readonly ClientRoute[]): Router<ClientRoute> {
  let router = routerByRoutes.get(routes);
  if (router === undefined) {
    router = createRouter(routes.map((route) => ({ pattern: route.pattern, value: route })));
    routerByRoutes.set(routes, router);
  }
  return router;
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
  const found = routerFor(routes).match(split.path);
  return found === null
    ? null
    : { locale: split.locale, params: found.params, pathname: split.path, route: found.value };
}

export function isSpaRoute(match: ClientRouteMatch | null): boolean {
  return match?.route.render === "client" && match.route.navigation === "spa";
}

export function sameSpaScope(a: ClientRouteMatch, b: ClientRouteMatch): boolean {
  return (
    isSpaRoute(a) && isSpaRoute(b) && a.locale === b.locale && a.route.layout === b.route.layout
  );
}

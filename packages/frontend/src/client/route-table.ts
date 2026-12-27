import type { ClientRoute } from "../routing/navigation.ts";
import { createRouter, type Router } from "../routing/router.ts";
import { splitLocalePath, type LocalePathConfig } from "@kamski-js/i18n";

export type { ClientRoute } from "../routing/navigation.ts";

export type ClientI18n = LocalePathConfig;

export interface ClientRouteMatch {
  route: ClientRoute;
  params: Record<string, string | string[]>;
  locale: string;
  pathname: string;
}

export function splitClientLocale(
  pathname: string,
  lang: string,
  i18n: ClientI18n | undefined,
): { locale: string; path: string } | null {
  return i18n === undefined ? { locale: lang, path: pathname } : splitLocalePath(pathname, i18n);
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

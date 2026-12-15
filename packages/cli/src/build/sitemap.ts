import { escapeXml, type KamskiConfig } from "@kamski-js/frontend/internal/build";
import { localizePath } from "@kamski-js/i18n";

export interface SitemapAlternate {
  locale: string;
  path: string;
}

export function renderSitemapXml(
  site: string,
  paths: readonly string[],
  alternatesByPath?: ReadonlyMap<string, readonly SitemapAlternate[]>,
): string {
  const hasAlternates =
    alternatesByPath !== undefined &&
    paths.some((path) => (alternatesByPath.get(path)?.length ?? 0) > 0);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    hasAlternates
      ? '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'
      : '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const path of paths) {
    lines.push("  <url>", `    <loc>${escapeXml(site + path)}</loc>`);
    for (const alternate of alternatesByPath?.get(path) ?? []) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeXml(alternate.locale)}" href="${escapeXml(site + alternate.path)}"/>`,
      );
    }
    lines.push("  </url>");
  }
  lines.push("</urlset>", "");
  return lines.join("\n");
}

export interface SitemapRoute {
  path: string;
  pattern: string;
  alternates?: readonly SitemapAlternate[] | undefined;
}

export interface SitemapDeclarationSummary {
  render: string;
  sitemap?: boolean | readonly string[] | undefined;
}

export function sitemapPlan(args: {
  declarations: Readonly<Record<string, SitemapDeclarationSummary>>;
  i18n: { locales: readonly string[]; localize(path: string, locale: string): string } | undefined;
  routes: readonly SitemapRoute[];
}): { alternatesByPath: Map<string, readonly SitemapAlternate[]>; paths: string[] } {
  const paths: string[] = [],
    alternatesByPath = new Map<string, readonly SitemapAlternate[]>(),
    renderedPaths = new Set(args.routes.map((route) => route.path)),
    { i18n } = args,
    add = (path: string, alternates?: readonly SitemapAlternate[]): void => {
      if (!paths.includes(path)) {
        paths.push(path);
        if (alternates !== undefined && alternates.length > 0) {
          alternatesByPath.set(path, alternates);
        }
      }
    };
  for (const route of args.routes) {
    const declaration = args.declarations[route.pattern];
    if (declaration?.sitemap !== false && !Array.isArray(declaration?.sitemap)) {
      add(route.path, route.alternates);
    }
  }
  for (const [pattern, declaration] of Object.entries(args.declarations)) {
    const declared = declaredSitemapPaths(pattern, declaration);
    for (const path of declared) {
      if (i18n === undefined) {
        if (declaration.render !== "static" || renderedPaths.has(path)) {
          add(path);
        }
      } else {
        const variants = i18n.locales
          .map((locale) => ({ locale, path: i18n.localize(path, locale) }))
          .filter((variant) => declaration.render !== "static" || renderedPaths.has(variant.path));
        for (const variant of variants) {
          add(variant.path, variants);
        }
      }
    }
  }
  return { alternatesByPath, paths };
}

function declaredSitemapPaths(
  pattern: string,
  declaration: SitemapDeclarationSummary,
): readonly string[] {
  if (declaration.sitemap === true) {
    return [pattern];
  }
  if (declaration.sitemap === false || declaration.sitemap === undefined) {
    return [];
  }
  return declaration.sitemap;
}

export function sitemapPlanForConfig(args: {
  config: KamskiConfig;
  declarations: Readonly<Record<string, SitemapDeclarationSummary>>;
  routes: readonly SitemapRoute[];
}): { alternatesByPath: Map<string, readonly SitemapAlternate[]>; paths: string[] } {
  const i18nConfig = args.config.i18n;
  return sitemapPlan({
    declarations: args.declarations,
    i18n:
      i18nConfig === undefined
        ? undefined
        : {
            locales: i18nConfig.locales,
            localize: (path: string, locale: string): string =>
              localizePath(path, locale, i18nConfig),
          },
    routes: args.routes,
  });
}

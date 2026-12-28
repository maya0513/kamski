export interface SitemapAlternate {
  locale: string;
  path: string;
}

export interface SitemapDeclaration {
  render: string;
  sitemap?: boolean | readonly string[] | undefined;
}

export interface SitemapRoute {
  alternates?: readonly SitemapAlternate[] | undefined;
  path: string;
  pattern: string;
}

export interface SitemapPlan {
  alternatesByPath: Map<string, SitemapAlternate[]>;
  paths: string[];
}

function escapeXmlText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderSitemapXml(
  site: string,
  paths: readonly string[],
  alternatesByPath?: ReadonlyMap<string, readonly SitemapAlternate[]>,
): string {
  const hasAlternates =
    alternatesByPath !== undefined &&
    [...alternatesByPath.values()].some((alternates) => alternates.length > 0);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    hasAlternates
      ? '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'
      : '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const path of paths) {
    lines.push("  <url>", `    <loc>${escapeXmlText(site + path)}</loc>`);
    for (const alternate of alternatesByPath?.get(path) ?? []) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeXmlText(alternate.locale)}" href="${escapeXmlText(site + alternate.path)}"/>`,
      );
    }
    lines.push("  </url>");
  }
  lines.push("</urlset>", "");
  return lines.join("\n");
}

export function sitemapPlan(args: {
  declarations: Readonly<Record<string, SitemapDeclaration>>;
  i18n:
    | {
        defaultLocale?: string | undefined;
        locales: readonly string[];
        localize(path: string, locale: string): string;
      }
    | undefined;
  routes: readonly SitemapRoute[];
}): SitemapPlan {
  const paths: string[] = [];
  const alternatesByPath = new Map<string, SitemapAlternate[]>();
  const add = (path: string, alternates?: readonly SitemapAlternate[]): void => {
    if (!paths.includes(path)) {
      paths.push(path);
    }
    if (alternates !== undefined && alternates.length > 0 && !alternatesByPath.has(path)) {
      alternatesByPath.set(path, [...alternates]);
    }
  };
  const expand = (path: string): void => {
    if (args.i18n === undefined) {
      add(path);
      return;
    }
    const alternates = args.i18n.locales.map((locale) => ({
      locale,
      path: (args.i18n as NonNullable<typeof args.i18n>).localize(path, locale),
    }));
    for (const alternate of alternates) {
      add(alternate.path, alternates);
    }
  };
  for (const [pattern, declaration] of Object.entries(args.declarations)) {
    if (pattern === "/404" || pattern === "/500" || declaration.sitemap === false) {
      continue;
    }
    if (declaration.render === "static") {
      const rendered = args.routes.filter((route) => route.pattern === pattern);
      const candidates = Array.isArray(declaration.sitemap)
        ? rendered.filter((route) =>
            (declaration.sitemap as readonly string[]).includes(route.path),
          )
        : rendered;
      const renderedPaths = new Set(rendered.map((route) => route.path));
      for (const route of candidates) {
        const alternates =
          route.alternates?.some((alternate) => alternate.path === route.path) === true
            ? route.alternates.filter((alternate) => renderedPaths.has(alternate.path))
            : route.alternates;
        if (alternates !== undefined && alternates.length > 0) {
          add(route.path, alternates);
        } else if (args.i18n === undefined) {
          add(route.path);
        } else {
          add(route.path, [
            {
              locale: args.i18n.defaultLocale ?? (args.i18n.locales[0] as string),
              path: route.path,
            },
          ]);
        }
      }
    } else if (declaration.sitemap === true) {
      expand(pattern);
    } else if (Array.isArray(declaration.sitemap)) {
      for (const path of declaration.sitemap) {
        expand(path);
      }
    }
  }
  return { alternatesByPath, paths };
}

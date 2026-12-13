export type RenderKind = "static" | "server" | "client";

export type NavigationKind = "document" | "client" | "spa";

export interface PageDeclarationSummary {
  render: RenderKind;
  navigation?: NavigationKind | undefined;
  sitemap?: boolean | readonly string[] | undefined;
}

export function effectiveNavigation(
  render: RenderKind,
  declared: NavigationKind | undefined,
  clientNavigation: boolean | undefined,
): NavigationKind {
  if (declared !== undefined) {
    return declared;
  }
  if (render === "client") {
    return "spa";
  }
  return clientNavigation === true ? "client" : "document";
}

export function clientPageSlug(pattern: string): string {
  const base = pattern
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.replaceAll(/[^A-Za-z0-9_-]/gu, "_"))
    .join("-");
  let hash = 5381;
  for (const byte of new TextEncoder().encode(pattern)) {
    hash = (hash * 33 + byte) % 4_294_967_296;
  }
  return `${base === "" ? "index" : base}-${hash.toString(36)}`;
}

export function clientPageSrc(pattern: string): string {
  return `/assets/pages/${clientPageSlug(pattern)}.js`;
}

export interface ClientRoute {
  pattern: string;
  render: RenderKind;
  navigation: NavigationKind;
  layout: string;
  src?: string;
}

export function clientRouteTable(args: {
  pages: readonly { pattern: string; layout: string }[];
  declarations: Readonly<Record<string, PageDeclarationSummary>>;
  clientNavigation: boolean | undefined;
}): ClientRoute[] {
  return args.pages.map((page) => {
    const declaration = args.declarations[page.pattern];
    if (declaration === undefined) {
      throw new Error(`missing page declaration for ${page.pattern}`);
    }
    return {
      layout: page.layout,
      navigation: effectiveNavigation(
        declaration.render,
        declaration.navigation,
        args.clientNavigation,
      ),
      pattern: page.pattern,
      render: declaration.render,
      ...(declaration.render === "client" ? { src: clientPageSrc(page.pattern) } : {}),
    };
  });
}

export function navigationSpread(args: {
  navigation: NavigationKind;
  loaderSrc: string | undefined;
  islandCount: number;
  clientPage?: boolean | undefined;
}): { navigationSrc?: string } {
  if (
    args.navigation === "client" &&
    args.loaderSrc !== undefined &&
    args.islandCount === 0 &&
    args.clientPage !== true
  ) {
    return { navigationSrc: args.loaderSrc };
  }
  return {};
}

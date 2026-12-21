const encoder = new TextEncoder();

export type RenderKind = "static" | "server" | "client";

export type NavigationKind = "document" | "swap" | "spa";

export interface PageDeclarationSummary {
  render: RenderKind;
  navigation?: NavigationKind | undefined;
  sitemap?: boolean | readonly string[] | undefined;
}

export function effectiveNavigation(
  render: RenderKind,
  declared: NavigationKind | undefined,
  swapNavigation: boolean | undefined,
): NavigationKind {
  if (declared !== undefined) {
    return declared;
  }
  if (render === "client") {
    return "spa";
  }
  return swapNavigation === true ? "swap" : "document";
}

export function clientPageSlug(pattern: string): string {
  const base = pattern
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.replaceAll(/[^A-Za-z0-9_-]/gu, "_"))
    .join("-");
  let hash = 5381;
  for (const byte of encoder.encode(pattern)) {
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
  swapNavigation: boolean | undefined;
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
        args.swapNavigation,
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
    args.navigation === "swap" &&
    args.loaderSrc !== undefined &&
    args.islandCount === 0 &&
    args.clientPage !== true
  ) {
    return { navigationSrc: args.loaderSrc };
  }
  return {};
}

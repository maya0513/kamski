import { firstCodePoint } from "../escape.ts";
import type { NavigationMode, PrefetchDeclaration, RenderMode } from "./page-declaration.ts";

export type NavigationKind = NavigationMode;

export interface PageDeclarationSummary {
  cache?: boolean | undefined;
  hasLoad?: boolean | undefined;
  navigation?: NavigationMode | undefined;
  prefetch?: PrefetchDeclaration | undefined;
  render: RenderMode;
  sitemap?: boolean | readonly string[] | undefined;
  streaming?: boolean | undefined;
  title?: string | undefined;
}

export interface ClientRoute {
  layout: string;
  navigation: NavigationMode;
  pattern: string;
  prefetch?: PrefetchDeclaration | undefined;
  render: RenderMode;
  src?: string | undefined;
}

export function effectiveNavigation(
  render: RenderMode,
  declared: NavigationMode | undefined,
  swapNavigation: boolean | undefined,
): NavigationMode {
  if (declared !== undefined) {
    return declared;
  }
  if (render === "client") {
    return "spa";
  }
  return swapNavigation === true ? "swap" : "document";
}

function slugHash(pattern: string): string {
  let hash = 5381;
  for (const char of pattern) {
    hash = (hash * 33 + firstCodePoint(char)) % 4_294_967_296;
  }
  return hash.toString(36);
}

export function clientPageSlug(pattern: string): string {
  const segments = pattern.split("/").filter((segment) => segment !== ""),
    base =
      segments.length === 0
        ? "index"
        : segments
            .map((segment) =>
              segment
                .replaceAll("[...", "_")
                .replaceAll("[", "_")
                .replaceAll("]", "_")
                .replaceAll(/[^A-Za-z0-9_-]/gu, "-"),
            )
            .join("-");
  return `${base}-${slugHash(pattern)}`;
}

export function clientPageSrc(pattern: string): string {
  return `/assets/pages/${clientPageSlug(pattern)}.js`;
}

export function clientRouteTable(args: {
  declarations: Readonly<Record<string, PageDeclarationSummary>>;
  pages: readonly { layout: string; pattern: string }[];
  swapNavigation: boolean | undefined;
}): ClientRoute[] {
  return args.pages.map((page) => {
    const declaration = args.declarations[page.pattern];
    if (declaration === undefined) {
      throw new Error(`missing page declaration for ${page.pattern}`);
    }
    const { render } = declaration,
      route: ClientRoute = {
        layout: page.layout,
        navigation: effectiveNavigation(render, declaration.navigation, args.swapNavigation),
        pattern: page.pattern,
        ...(declaration.prefetch === undefined ? {} : { prefetch: declaration.prefetch }),
        render,
      };
    if (render === "client") {
      route.src = clientPageSrc(page.pattern);
    }
    return route;
  });
}

export function navigationSpread(args: {
  clientPage?: boolean | undefined;
  islandCount: number;
  loaderSrc: string | undefined;
  navigation: NavigationMode | undefined;
}): { navigationSrc?: string | undefined } {
  if (
    args.navigation === "swap" &&
    args.islandCount === 0 &&
    args.loaderSrc !== undefined &&
    args.clientPage !== true
  ) {
    return { navigationSrc: args.loaderSrc };
  }
  return {};
}

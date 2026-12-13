import { isSpaRoute, sameSpaScope, type ClientRouteMatch } from "./route-table.ts";

export type NavigationDecision = "spa" | "client" | "document";

export function decideNavigation(
  current: ClientRouteMatch | null,
  target: ClientRouteMatch | null,
  hasRoutes: boolean,
): NavigationDecision {
  if (!hasRoutes) {
    return "client";
  }
  if (current !== null && target !== null && sameSpaScope(current, target)) {
    return "spa";
  }
  if (isSpaRoute(current) || target?.route.render === "client") {
    return "document";
  }
  if (
    target?.route.navigation === "client" &&
    (current === null || current.route.navigation === "client")
  ) {
    return "client";
  }
  return "document";
}

export function sanitizeDocument(doc: Document): void {
  for (const el of doc.querySelectorAll("script[src], iframe, object, embed, base")) {
    el.remove();
  }
  for (const el of doc.querySelectorAll("*")) {
    for (let i = el.attributes.length - 1; i >= 0; i -= 1) {
      const attr = el.attributes[i] as Attr,
        name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc") {
        el.removeAttribute(attr.name);
      } else if (name === "href" || name === "src" || name === "action" || name === "formaction") {
        const value = attr.value.trim().toLowerCase();
        if (
          value.startsWith(`${String.fromCodePoint(106)}avascript:`) ||
          value.startsWith("data:text/html")
        ) {
          el.removeAttribute(attr.name);
        }
      }
    }
  }
}

interface HistoryState {
  kamskiScroll?: number;
}

export function scrollFromState(state: unknown): number | undefined {
  if (typeof state === "object" && state !== null) {
    const value = (state as HistoryState).kamskiScroll;
    return typeof value === "number" ? value : undefined;
  }
  return undefined;
}

export function saveScroll(): void {
  const state: unknown = globalThis.history.state,
    base = typeof state === "object" && state !== null ? state : {};
  globalThis.history.replaceState(
    { ...base, kamskiScroll: globalThis.scrollY },
    "",
    globalThis.location.href,
  );
}

export function scrollFor(url: string, restore?: number): void {
  if (restore !== undefined) {
    globalThis.scrollTo(0, restore);
    return;
  }
  const { hash } = new URL(url, globalThis.location.href);
  if (hash.length > 1) {
    const id = decodeURIComponent(hash.slice(1)).replaceAll('"', String.raw`\"`);
    const target = document.querySelector(`[id="${id}"]`);
    if (target !== null) {
      target.scrollIntoView();
      return;
    }
  }
  globalThis.scrollTo(0, 0);
}

export function anchorOf(event: Event): HTMLAnchorElement | null {
  const { target } = event;
  if (!(target instanceof Element)) {
    return null;
  }
  const anchor = target.closest<HTMLAnchorElement>("a[href]");
  if (anchor === null || anchor.hasAttribute("download")) {
    return null;
  }
  const targetAttr = anchor.getAttribute("target");
  if (targetAttr !== null && targetAttr !== "_self") {
    return null;
  }
  return anchor;
}

export async function fetchNavigationHtml(url: string): Promise<string> {
  const response = await globalThis.fetch(url, {
    headers: { "x-kamski-navigation": "1" },
  });
  if (!response.ok) {
    throw new Error(`navigation fetch failed: ${response.status}`);
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("text/html")) {
    throw new Error("navigation fetch did not return HTML");
  }
  const finalUrl = new URL(response.url || url, globalThis.location.href);
  if (finalUrl.origin !== globalThis.location.origin) {
    throw new Error("navigation fetch left the origin");
  }
  return response.text();
}

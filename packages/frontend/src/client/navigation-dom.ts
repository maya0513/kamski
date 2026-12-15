import {
  isSpaRoute,
  sameSpaScope,
  splitClientLocale,
  type ClientI18n,
  type ClientRouteMatch,
} from "./route-table.ts";
import { localePrefix } from "@kamski-js/i18n";

export type NavigationDecision = "spa" | "swap" | "document";

export function decideNavigation(
  current: ClientRouteMatch | null,
  target: ClientRouteMatch | null,
  hasRoutes: boolean,
): NavigationDecision {
  if (!hasRoutes) {
    return "swap";
  }
  if (current !== null && target !== null && sameSpaScope(current, target)) {
    return "spa";
  }
  if (isSpaRoute(current) || target?.route.render === "client") {
    return "document";
  }
  if (
    target?.route.navigation === "swap" &&
    (current === null || current.route.navigation === "swap")
  ) {
    return "swap";
  }
  return "document";
}

const REMOVED_TAGS: ReadonlySet<string> = new Set([
  "BASE",
  "EMBED",
  "IFRAME",
  "OBJECT",
  "base",
  "embed",
  "iframe",
  "object",
]);

function isUnsafeUrl(raw: string): boolean {
  let start = 0;
  while (start < raw.length && (raw.codePointAt(start) as number) <= 32) {
    start += 1;
  }
  const first = raw.codePointAt(start) ?? 0;
  if (
    first !== 106 &&
    first !== 74 &&
    first !== 100 &&
    first !== 68 &&
    !(first > 127 && raw.trimStart() !== raw)
  ) {
    return false;
  }
  const value = raw.trimStart().toLowerCase();
  return (
    value.startsWith(`${String.fromCodePoint(106)}avascript:`) || value.startsWith("data:text/html")
  );
}

function sanitizeAttributes(el: Element): void {
  const attrs = el.attributes;
  for (let i = attrs.length - 1; i >= 0; i -= 1) {
    const attr = attrs[i] as Attr,
      rawName = attr.name,
      name = rawName.toLowerCase();
    if (name.startsWith("on") || name === "srcdoc") {
      el.removeAttribute(rawName);
    } else if (
      (name === "href" || name === "src" || name === "action" || name === "formaction") &&
      isUnsafeUrl(attr.value)
    ) {
      el.removeAttribute(rawName);
    }
  }
}

export function sanitizeDocument(doc: Document): void {
  for (const el of doc.querySelectorAll("*")) {
    const tag = el.tagName;
    if (
      REMOVED_TAGS.has(tag) ||
      ((tag === "SCRIPT" || tag === "script") && el.hasAttribute("src"))
    ) {
      el.remove();
    } else {
      sanitizeAttributes(el);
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
    throw new Error(
      `navigation fetch answered status ${response.status}: the target page did not render, so navigation falls back to a document load`,
    );
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("text/html")) {
    throw new Error(
      "navigation fetch did not return HTML: the target answered with a non-HTML content type, so navigation falls back to a document load",
    );
  }
  const finalUrl = new URL(response.url || url, globalThis.location.href);
  if (finalUrl.origin !== globalThis.location.origin) {
    throw new Error(
      "navigation fetch redirected to another origin: swap navigation stays on this origin, so navigation falls back to a document load",
    );
  }
  return response.text();
}

function localizedClientPath(path: string, locale: string, i18n: ClientI18n): string {
  const prefix = localePrefix(locale, i18n);
  if (prefix === "") {
    return path;
  }
  return path === "/" ? prefix : `${prefix}${path}`;
}

interface SwitcherAnchor {
  anchor: HTMLAnchorElement;
  locale: string;
}

interface SwitcherCache {
  anchors: SwitcherAnchor[];
  i18n: ClientI18n;
  targetPath: string;
}

let switcherCache: SwitcherCache | null = null;

export function syncAlternateLinks(
  previousPath: string | undefined,
  targetUrl: string,
  i18n: ClientI18n | undefined,
): void {
  if (i18n === undefined) {
    return;
  }
  const target = new URL(targetUrl, globalThis.location.href),
    split = splitClientLocale(target.pathname, i18n.defaultLocale, i18n);
  if (split === null) {
    return;
  }
  for (const link of document.head.querySelectorAll<HTMLLinkElement>(
    'link[rel="alternate"][hreflang]',
  )) {
    const declared = link.getAttribute("hreflang") as string,
      locale = declared === "x-default" ? i18n.defaultLocale : declared;
    if (i18n.locales.includes(locale)) {
      const href = new URL(link.href, globalThis.location.href);
      href.pathname = localizedClientPath(split.path, locale, i18n);
      if (link.href !== href.href) {
        link.href = href.href;
      }
    }
  }
  if (previousPath === undefined) {
    return;
  }
  const hrefByLocale = new Map<string, string>();
  const hrefFor = (locale: string): string => {
    let href = hrefByLocale.get(locale);
    if (href === undefined) {
      href = `${localizedClientPath(split.path, locale, i18n)}${target.search}${target.hash}`;
      hrefByLocale.set(locale, href);
    }
    return href;
  };
  const cached = switcherCache;
  if (
    cached?.i18n === i18n &&
    cached.targetPath === previousPath &&
    cached.anchors.length > 0 &&
    cached.anchors.every((entry) => entry.anchor.isConnected)
  ) {
    for (const entry of cached.anchors) {
      const href = hrefFor(entry.locale);
      if (entry.anchor.getAttribute("href") !== href) {
        entry.anchor.href = href;
      }
    }
    cached.targetPath = split.path;
    return;
  }
  const anchors: SwitcherAnchor[] = [];
  for (const anchor of document.body.querySelectorAll<HTMLAnchorElement>("a[href][hreflang]")) {
    const locale = anchor.getAttribute("hreflang") as string;
    if (i18n.locales.includes(locale) && anchor.origin === globalThis.location.origin) {
      const anchorSplit = splitClientLocale(anchor.pathname, i18n.defaultLocale, i18n);
      if (anchorSplit?.path === previousPath) {
        anchors.push({ anchor, locale });
        anchor.href = hrefFor(locale);
      }
    }
  }
  switcherCache = { anchors, i18n, targetPath: split.path };
}

export function focusElement(element: Element): void {
  const target = element as HTMLElement;
  if (!target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1");
  }
  target.focus({ preventScroll: true });
}

export function focusRendered(root: Element, kind: "error" | "page"): void {
  const target =
    (kind === "error" ? root.querySelector('[role="alert"]') : null) ??
    root.querySelector("h1") ??
    root;
  focusElement(target);
}

export interface NavigateOptions {
  replace?: boolean;
}

export function navigate(url: string, options?: NavigateOptions): void {
  const handled = !globalThis.dispatchEvent(
    new CustomEvent("kamski:navigate", {
      cancelable: true,
      detail: { replace: options?.replace === true, url },
    }),
  );
  if (!handled) {
    if (options?.replace === true) {
      globalThis.location.replace(url);
    } else {
      globalThis.location.assign(url);
    }
  }
}

export function focusHashTarget(url: string): boolean {
  const { hash } = new URL(url, globalThis.location.href);
  if (hash.length <= 1) {
    return false;
  }
  const id = decodeURIComponent(hash.slice(1)).replaceAll('"', String.raw`\"`);
  const target = document.querySelector<HTMLElement>(`[id="${id}"]`);
  if (target === null) {
    return false;
  }
  focusElement(target);
  target.scrollIntoView();
  return true;
}

export function focusSwappedDocument(url: string, push: boolean): void {
  if (push && focusHashTarget(url)) {
    return;
  }
  const target =
    document.body.querySelector<HTMLElement>("h1") ??
    document.body.querySelector<HTMLElement>("main") ??
    document.body;
  focusElement(target);
}

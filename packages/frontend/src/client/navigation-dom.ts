import {
  sameSpaScope,
  splitClientLocale,
  type ClientI18n,
  type ClientRouteMatch,
} from "./route-table.ts";
import type { ImageManifest } from "../render/image.ts";
import { responseCacheable } from "./prefetch.ts";

export type NavigationDecision = "document" | "spa" | "swap";

export function decideNavigation(
  current: ClientRouteMatch | null,
  target: ClientRouteMatch | null,
  hasRoutes: boolean,
): NavigationDecision {
  if (current !== null && target !== null && sameSpaScope(current, target)) {
    return "spa";
  }
  if (
    target?.route.navigation === "swap" &&
    current?.route.navigation !== "document" &&
    !(hasRoutes && current?.route.navigation === "spa")
  ) {
    return "swap";
  }
  return "document";
}

const URL_ATTRIBUTES = new Set(["action", "formaction", "href", "src", "xlink:href"]);

function isUnsafeUrl(value: string): boolean {
  const normalized = value
    .replaceAll(/[\t\n\r]/gu, "")
    .replace(/^[\s\uFEFF]+/u, "")
    .toLowerCase();
  return (
    normalized.startsWith(["java", "script:"].join("")) ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html")
  );
}

export function sanitizeDocument(doc: Document): void {
  for (const element of doc.querySelectorAll("base, embed, iframe, object, script[src]")) {
    element.remove();
  }
  for (const meta of doc.querySelectorAll("meta")) {
    if (meta.getAttribute("http-equiv")?.toLowerCase() === "refresh") {
      meta.remove();
    }
  }
  for (const element of doc.querySelectorAll("*")) {
    for (const attribute of element.attributes) {
      const name = attribute.name.toLowerCase();
      if (
        name.startsWith("on") ||
        name === "ping" ||
        name === "srcdoc" ||
        (URL_ATTRIBUTES.has(name) && isUnsafeUrl(attribute.value))
      ) {
        element.removeAttribute(attribute.name);
      }
    }
  }
}

function localizedPath(path: string, locale: string, i18n: ClientI18n): string {
  const split = splitClientLocale(path, i18n.defaultLocale, {
      ...i18n,
      prefixDefaultLocale: true,
    }),
    base = split?.path ?? path;
  if (locale === i18n.defaultLocale && !i18n.prefixDefaultLocale) {
    return base;
  }
  return base === "/" ? `/${locale}` : `/${locale}${base}`;
}

let cachedAnchors: HTMLAnchorElement[] = [];
let cachedTargetPath: string | null = null;

function switcherAnchors(previousPath: string): HTMLAnchorElement[] {
  if (
    cachedTargetPath === previousPath &&
    cachedAnchors.length > 0 &&
    cachedAnchors.every((anchor) => anchor.isConnected)
  ) {
    return cachedAnchors;
  }
  cachedAnchors = [...document.querySelectorAll<HTMLAnchorElement>("a[hreflang]")];
  return cachedAnchors;
}

export function syncAlternateLinks(
  previousPath: string | undefined,
  targetUrl: string,
  i18n: ClientI18n | undefined,
): void {
  if (i18n === undefined) {
    return;
  }
  const target = new URL(targetUrl, globalThis.location.href);
  if (splitClientLocale(target.pathname, i18n.defaultLocale, i18n) === null) {
    return;
  }
  for (const link of document.head.querySelectorAll<HTMLLinkElement>("link[hreflang]")) {
    const { hreflang } = link,
      locale = hreflang === "x-default" ? i18n.defaultLocale : hreflang;
    if (i18n.locales.includes(locale)) {
      const current = link.getAttribute("href") ?? "",
        origin = /^https?:\/\/[^/]+/u.exec(current)?.[0] ?? "",
        next = `${origin}${localizedPath(target.pathname, locale, i18n)}`;
      if (current !== next) {
        link.href = next;
      }
    }
  }
  if (previousPath === undefined) {
    cachedTargetPath = target.pathname;
    return;
  }
  for (const anchor of switcherAnchors(previousPath)) {
    const locale = anchor.hreflang,
      href = anchor.getAttribute("href") ?? "";
    if (
      i18n.locales.includes(locale) &&
      href.startsWith("/") &&
      !href.startsWith("//") &&
      href.split(/[?#]/u)[0] === localizedPath(previousPath, locale, i18n)
    ) {
      const next = `${localizedPath(target.pathname, locale, i18n)}${target.search}${target.hash}`;
      if (href !== next) {
        anchor.href = next;
      }
    }
  }
  cachedTargetPath = target.pathname;
}

export function scrollFromState(state: unknown): number | undefined {
  if (typeof state !== "object" || state === null) {
    return undefined;
  }
  const value = (state as Record<string, unknown>).kamskiScroll;
  return typeof value === "number" ? value : undefined;
}

export function saveScroll(): void {
  const state = globalThis.history.state as unknown,
    base = typeof state === "object" && state !== null ? (state as Record<string, unknown>) : {};
  if (scrollFromState(state) === globalThis.scrollY) {
    return;
  }
  globalThis.history.replaceState(
    { ...base, kamskiScroll: globalThis.scrollY },
    "",
    globalThis.location.href,
  );
}

function elementById(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[id="${id.replaceAll('"', String.raw`\"`)}"]`);
}

export function focusHashTarget(url: string): boolean {
  const hash = url.includes("#") ? url.slice(url.indexOf("#")) : url;
  if (hash.length <= 1) {
    return false;
  }
  const target = elementById(decodeURIComponent(hash.slice(1)));
  if (target === null) {
    return false;
  }
  if (!target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1");
  }
  target.focus();
  target.scrollIntoView();
  return true;
}

export function focusSwappedDocument(url: string, focus = true): void {
  if (!focus) {
    return;
  }
  if (focusHashTarget(url)) {
    return;
  }
  const target =
    document.body.querySelector<HTMLElement>("h1") ??
    document.body.querySelector<HTMLElement>("main");
  if (target !== null) {
    if (!target.hasAttribute("tabindex")) {
      target.setAttribute("tabindex", "-1");
    }
    target.focus();
  }
}

export function scrollFor(url: string, saved?: number): void {
  const { hash } = new URL(url, globalThis.location.href);
  if (hash.length > 1) {
    const target = elementById(decodeURIComponent(hash.slice(1)));
    if (target !== null) {
      target.scrollIntoView();
      return;
    }
  }
  globalThis.scrollTo(0, saved ?? 0);
}

export interface NavigationPage {
  cacheable: boolean;
  html: string;
}

export async function fetchNavigationPage(url: string): Promise<NavigationPage> {
  const response = await fetch(url, { headers: { "x-kamski-navigation": "1" } });
  if (!response.ok) {
    throw new Error(`navigation fetch answered status ${response.status}`);
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.startsWith("text/html")) {
    throw new Error("navigation fetch did not return HTML");
  }
  if (response.url !== "" && new URL(response.url).origin !== globalThis.location.origin) {
    throw new Error("navigation fetch redirected to another origin");
  }
  return { cacheable: responseCacheable(response.headers), html: await response.text() };
}

export async function fetchNavigationHtml(url: string): Promise<string> {
  const page = await fetchNavigationPage(url);
  return page.html;
}

export function applySwappedDocument(html: string): void {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  sanitizeDocument(parsed);
  document.title = parsed.title;
  if (parsed.documentElement.lang !== "") {
    document.documentElement.lang = parsed.documentElement.lang;
  }
  for (const link of document.head.querySelectorAll('link[rel="alternate"][hreflang]')) {
    link.remove();
  }
  for (const link of parsed.head.querySelectorAll('link[rel="alternate"][hreflang]')) {
    document.head.append(document.importNode(link, true));
  }
  document.body.innerHTML = parsed.body.innerHTML;
}

export async function remountIslands(
  options: {
    imageManifest?: ImageManifest | undefined;
    remount?(url: string): unknown;
  },
  url: string,
): Promise<void> {
  if (options.remount !== undefined) {
    await options.remount(url);
    return;
  }
  const { mountIslands } = await import("./islands.ts");
  await mountIslands({ imageManifest: options.imageManifest });
}

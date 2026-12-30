import { fireAndForget } from "../fire-and-forget.ts";
import type { ImageManifest } from "../render/image.ts";
import type { ClientRoute } from "../routing/navigation.ts";
import type { ImportModule } from "./import-module.ts";
import {
  decideNavigation,
  fetchNavigationHtml,
  focusHashTarget,
  focusSwappedDocument,
  sanitizeDocument,
  saveScroll,
  scrollFor,
  scrollFromState,
  syncAlternateLinks,
} from "./navigation-dom.ts";
import type { PageMessages } from "./page-messages.ts";
import {
  isSpaRoute,
  matchClientRoute,
  sameSpaScope,
  servedClientPathname,
  type ClientI18n,
  type ClientRouteMatch,
} from "./route-table.ts";
import { createClientPageRenderer, type ClientPageRenderer } from "./spa.ts";

export interface ClientNavigationOptions {
  fallback?(url: string): void;
  fetchHtml?(url: string): Promise<string>;
  i18n?: ClientI18n | undefined;
  imageManifest?: ImageManifest | undefined;
  importModule?: ImportModule | undefined;
  lang?: string | undefined;
  pageMessages?: PageMessages | undefined;
  remount?(url: string): unknown;
  routes?: readonly ClientRoute[] | undefined;
  title?: string | undefined;
}

export function navigate(url: string, options: { replace?: boolean | undefined } = {}): void {
  const event = new CustomEvent("kamski:navigate", {
    cancelable: true,
    detail: { replace: options.replace === true, url },
  });
  if (globalThis.dispatchEvent(event)) {
    if (options.replace === true) {
      globalThis.location.replace(url);
    } else {
      globalThis.location.assign(url);
    }
  }
}

interface NavigationState {
  fallback(url: string): void;
  fetchHtml(url: string): Promise<string>;
  lang: string;
  options: ClientNavigationOptions;
  renderer: ClientPageRenderer | null;
  spaGeneration: number;
  swapGeneration: number;
  tracked: ClientRouteMatch | null;
}

function currentUrl(): string {
  return `${globalThis.location.pathname}${globalThis.location.search}${globalThis.location.hash}`;
}

function anchorFrom(event: Event): HTMLAnchorElement | null {
  const { target } = event;
  if (!(target instanceof Element)) {
    return null;
  }
  const anchor = target.closest("a");
  return anchor instanceof HTMLAnchorElement ? anchor : null;
}

function matchRoute(state: NavigationState, pathname: string): ClientRouteMatch | null {
  const { routes } = state.options;
  return routes === undefined
    ? null
    : matchClientRoute(routes, pathname, { i18n: state.options.i18n, lang: state.lang });
}

function fail(state: NavigationState, url: string): void {
  try {
    state.fallback(url);
  } catch (error) {
    console.error(error);
  }
}

function getRenderer(state: NavigationState): ClientPageRenderer | undefined {
  const root = document.querySelector<HTMLElement>("[data-kamski-client-root]");
  if (root === null) {
    return undefined;
  }
  state.renderer ??= createClientPageRenderer({
    defaultTitle: state.options.title,
    imageManifest: state.options.imageManifest,
    importModule: state.options.importModule,
    pageMessages: state.options.pageMessages,
    root,
  });
  return state.renderer;
}

interface ShowSpaArgs {
  mode: "pop" | "push" | "replace";
  savedScroll?: number | undefined;
  state: NavigationState;
  target: ClientRouteMatch;
  url: string;
}

async function showSpa(args: ShowSpaArgs): Promise<void> {
  const { mode, savedScroll, state, target, url } = args,
    pageRenderer = getRenderer(state);
  if (pageRenderer === undefined) {
    fail(state, url);
    return;
  }
  state.spaGeneration += 1;
  const gen = state.spaGeneration,
    previousPath = globalThis.location.pathname;
  if (mode === "push") {
    saveScroll();
    globalThis.history.pushState({ kamskiScroll: 0 }, "", url);
  } else if (mode === "replace") {
    globalThis.history.replaceState({ kamskiScroll: 0 }, "", url);
  }
  syncAlternateLinks(previousPath, url, state.options.i18n);
  await pageRenderer.show(target, {
    focus: true,
    onRedirect: (redirectUrl) => {
      handleRedirect(state, redirectUrl, target);
    },
    url,
  });
  if (gen === state.spaGeneration && (mode === "pop" || !focusHashTarget(url))) {
    scrollFor(url, mode === "pop" ? savedScroll : undefined);
  }
}

function handleRedirect(state: NavigationState, url: string, from: ClientRouteMatch): void {
  const parsed = new URL(url, document.baseURI);
  if (parsed.origin !== globalThis.location.origin) {
    fail(state, url);
    return;
  }
  const target = matchRoute(state, parsed.pathname),
    served = servedClientPathname(state.options.routes, target, parsed.pathname),
    path = `${served}${parsed.search}${parsed.hash}`;
  if (target !== null && sameSpaScope(from, target)) {
    fireAndForget(showSpa({ mode: "replace", state, target, url: path }));
  } else {
    fail(state, path);
  }
}

function applySwappedDocument(state: NavigationState, html: string): void {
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
  state.renderer = null;
}

async function remountIslands(state: NavigationState, url: string): Promise<void> {
  if (state.options.remount !== undefined) {
    await state.options.remount(url);
    return;
  }
  const { mountIslands } = await import("./islands.ts");
  await mountIslands({ imageManifest: state.options.imageManifest });
}

async function swap(args: {
  mode: "pop" | "push";
  savedScroll?: number | undefined;
  state: NavigationState;
  url: string;
}): Promise<void> {
  const { mode, savedScroll, state, url } = args;
  state.swapGeneration += 1;
  const gen = state.swapGeneration;
  document.body.setAttribute("aria-busy", "true");
  try {
    const html = await state.fetchHtml(url);
    if (gen !== state.swapGeneration) {
      return;
    }
    applySwappedDocument(state, html);
    if (mode === "push") {
      if (state.options.routes !== undefined) {
        saveScroll();
      }
      globalThis.history.pushState(
        state.options.routes === undefined ? null : { kamskiScroll: 0 },
        "",
        url,
      );
    }
    await remountIslands(state, url);
    if (gen !== state.swapGeneration) {
      return;
    }
    scrollFor(url, mode === "pop" ? savedScroll : undefined);
    if (mode === "push") {
      focusSwappedDocument(url);
    }
  } catch {
    if (gen === state.swapGeneration) {
      fail(state, url);
    }
  } finally {
    if (gen === state.swapGeneration) {
      document.body.removeAttribute("aria-busy");
    }
  }
}

function go(args: {
  mode: "pop" | "push" | "replace";
  savedScroll?: number | undefined;
  state: NavigationState;
  url: string;
}): void {
  const { mode, savedScroll, state, url } = args;
  const parsed = new URL(url, document.baseURI);
  if (parsed.origin !== globalThis.location.origin) {
    fail(state, url);
    return;
  }
  const target = matchRoute(state, parsed.pathname),
    path = `${servedClientPathname(state.options.routes, target, parsed.pathname)}${parsed.search}${parsed.hash}`,
    decision =
      state.options.routes === undefined ? "swap" : decideNavigation(state.tracked, target, true);
  if (mode === "pop" && path !== `${parsed.pathname}${parsed.search}${parsed.hash}`) {
    globalThis.history.replaceState(globalThis.history.state, "", path);
  }
  if (decision === "spa" && target !== null) {
    state.tracked = target;
    fireAndForget(showSpa({ mode, savedScroll, state, target, url: path }));
  } else if (decision === "swap" && mode !== "replace") {
    state.tracked = target;
    fireAndForget(swap({ mode, savedScroll, state, url: path }));
  } else {
    fail(state, path);
  }
}

function clickPath(state: NavigationState, event: MouseEvent): string | null {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return null;
  }
  const anchor = anchorFrom(event);
  if (anchor === null || anchor.hasAttribute("download")) {
    return null;
  }
  const targetAttr = anchor.getAttribute("target");
  if (targetAttr !== null && targetAttr !== "_self") {
    return null;
  }
  const url = new URL(anchor.href);
  if (
    url.origin !== globalThis.location.origin ||
    (servedClientPathname(state.options.routes, matchRoute(state, url.pathname), url.pathname) ===
      globalThis.location.pathname &&
      url.search === globalThis.location.search)
  ) {
    return null;
  }
  const target = matchRoute(state, url.pathname),
    decision =
      state.options.routes === undefined ? "swap" : decideNavigation(state.tracked, target, true),
    served = servedClientPathname(state.options.routes, target, url.pathname);
  return decision === "document" ? null : served + url.search + url.hash;
}

function onPrefetch(state: NavigationState, event: Event): void {
  const anchor = anchorFrom(event);
  if (anchor === null || state.options.routes === undefined) {
    return;
  }
  const url = new URL(anchor.href);
  if (url.origin !== globalThis.location.origin) {
    return;
  }
  const target = matchRoute(state, url.pathname);
  if (
    target !== null &&
    target.route.prefetch !== "none" &&
    state.tracked !== null &&
    sameSpaScope(state.tracked, target)
  ) {
    getRenderer(state)?.prefetch(target);
  }
}

function bootSpa(state: NavigationState): void {
  const boot = matchRoute(state, globalThis.location.pathname),
    served = servedClientPathname(state.options.routes, boot, globalThis.location.pathname);
  if (served !== globalThis.location.pathname) {
    const { hash, search } = globalThis.location;
    globalThis.history.replaceState(globalThis.history.state, "", `${served}${search}${hash}`);
  }
  state.tracked = boot;
  if (isSpaRoute(boot) && boot !== null) {
    const pageRenderer = getRenderer(state);
    if (pageRenderer !== undefined) {
      fireAndForget(
        pageRenderer
          .show(boot, {
            initial: true,
            onRedirect: (redirectUrl) => {
              handleRedirect(state, redirectUrl, boot);
            },
            url: currentUrl(),
          })
          .catch((error: unknown) => {
            console.error(error);
          }),
      );
    }
  }
}

export function installClientNavigation(options: ClientNavigationOptions = {}): () => void {
  const state: NavigationState = {
    fallback:
      options.fallback ??
      ((url: string): void => {
        globalThis.location.assign(url);
      }),
    fetchHtml: options.fetchHtml ?? fetchNavigationHtml,
    lang: options.lang ?? (document.documentElement.lang || "en"),
    options,
    renderer: null,
    spaGeneration: 0,
    swapGeneration: 0,
    tracked: null,
  };
  const onClick = (event: MouseEvent): void => {
      const path = clickPath(state, event);
      if (path !== null) {
        event.preventDefault();
        go({ mode: "push", state, url: path });
      }
    },
    onPopState = (event: PopStateEvent): void => {
      go({ mode: "pop", savedScroll: scrollFromState(event.state), state, url: currentUrl() });
    },
    onNavigate = (event: Event): void => {
      const { detail } = event as CustomEvent<{ replace: boolean; url: string }>;
      event.preventDefault();
      go({ mode: detail.replace ? "replace" : "push", state, url: detail.url });
    },
    prefetch = (event: Event): void => {
      onPrefetch(state, event);
    };
  document.addEventListener("click", onClick);
  globalThis.addEventListener("popstate", onPopState);
  globalThis.addEventListener("kamski:navigate", onNavigate);
  document.addEventListener("pointerover", prefetch);
  document.addEventListener("focusin", prefetch);
  if (options.routes !== undefined) {
    globalThis.history.scrollRestoration = "manual";
    globalThis.addEventListener("scroll", saveScroll, { passive: true });
    bootSpa(state);
  }
  return () => {
    document.removeEventListener("click", onClick);
    globalThis.removeEventListener("popstate", onPopState);
    globalThis.removeEventListener("kamski:navigate", onNavigate);
    document.removeEventListener("pointerover", prefetch);
    document.removeEventListener("focusin", prefetch);
    globalThis.removeEventListener("scroll", saveScroll);
    state.renderer?.dispose();
  };
}

import {
  anchorOf,
  decideNavigation,
  type NavigationDecision,
  fetchNavigationHtml,
  focusHashTarget,
  focusSwappedDocument,
  sanitizeDocument,
  saveScroll,
  syncAlternateLinks,
  scrollFor,
  scrollFromState,
} from "./navigation-dom.ts";
import {
  matchClientRoute,
  sameSpaScope,
  type ClientI18n,
  type ClientRoute,
  type ClientRouteMatch,
} from "./route-table.ts";
import type { ImageManifest } from "../render/image.ts";
import type { PageMessages } from "./page-messages.ts";
import { createClientPageRenderer, type ClientPageRenderer } from "./spa.ts";

export { navigate, type NavigateOptions } from "./navigation-dom.ts";
export type NavigationFetchHtml = (url: string) => Promise<string>;
export type NavigationRemount = (url: string) => void;
export type NavigationFallback = (url: string) => void;

export interface ClientNavigationOptions {
  fetchHtml?: NavigationFetchHtml;
  remount?: NavigationRemount;
  fallback?: NavigationFallback;
  routes?: readonly ClientRoute[] | undefined;
  lang?: string | undefined;
  i18n?: ClientI18n | undefined;
  title?: string | undefined;
  imageManifest?: ImageManifest | undefined;
  importModule?: ((src: string) => Promise<unknown>) | undefined;
  pageMessages?: PageMessages | undefined;
}

interface NavigationContext {
  fallback: NavigationFallback;
  fetchHtml: NavigationFetchHtml;
  i18n: ClientI18n | undefined;
  imageManifest: ImageManifest | undefined;
  lang: string;
  remount: NavigationRemount;
  renderer: ClientPageRenderer | null;
  routes: readonly ClientRoute[] | undefined;
  state: { currentMatch: ClientRouteMatch | null; generation: number };
}

function matchFor(ctx: NavigationContext, pathname: string): ClientRouteMatch | null {
  const options = { i18n: ctx.i18n, lang: ctx.lang };
  return ctx.routes === undefined ? null : matchClientRoute(ctx.routes, pathname, options);
}

function decide(ctx: NavigationContext, target: ClientRouteMatch | null): NavigationDecision {
  return decideNavigation(ctx.state.currentMatch, target, ctx.routes !== undefined);
}

type ResolvedTarget =
  | { decision: "spa"; path: string; target: ClientRouteMatch }
  | { decision: "swap" | "document"; path: string; target: ClientRouteMatch | null };

function resolveTarget(ctx: NavigationContext, url: URL): ResolvedTarget {
  const target = matchFor(ctx, url.pathname),
    decision = decide(ctx, target),
    path = `${url.pathname}${url.search}${url.hash}`;
  if (decision === "spa" && target !== null) {
    return { decision, path, target };
  }
  return { decision: decision as "swap" | "document", path, target };
}

interface SpaTransition {
  focus: boolean;
  initial?: boolean | undefined;
  match: ClientRouteMatch;
  mode: "push" | "replace" | "pop";
  restore?: number | undefined;
  url: string;
}

function navigateSpa(ctx: NavigationContext, transition: SpaTransition): void {
  const { match, mode, restore, url } = transition;
  if (ctx.renderer === null) {
    ctx.fallback(url);
    return;
  }
  syncAlternateLinks(ctx.state.currentMatch?.pathname, url, ctx.i18n);
  if (mode === "push") {
    saveScroll();
    globalThis.history.pushState({ kamskiScroll: 0 }, "", url);
  } else if (mode === "replace") {
    globalThis.history.replaceState({ kamskiScroll: 0 }, "", url);
  }
  ctx.state.currentMatch = match;
  if (mode !== "pop") {
    scrollFor(url);
  }
  ctx.renderer
    .show(match, {
      focus: transition.focus,
      initial: transition.initial,
      onRedirect: (redirectUrl: string): void => {
        const resolved = new URL(redirectUrl, globalThis.location.href);
        if (resolved.origin !== globalThis.location.origin) {
          ctx.fallback(resolved.href);
          return;
        }
        const target = matchFor(ctx, resolved.pathname),
          path = `${resolved.pathname}${resolved.search}${resolved.hash}`;
        if (target !== null && sameSpaScope(match, target)) {
          navigateSpa(ctx, { focus: true, match: target, mode: "replace", url: path });
        } else {
          ctx.fallback(path);
        }
      },
      url,
    })
    .then(() => {
      if (mode === "pop" && ctx.state.currentMatch === match) {
        scrollFor(url, restore);
      }
      if (transition.focus && mode !== "pop") {
        focusHashTarget(url);
      }
    })
    .catch((error: unknown) => {
      console.error(error);
    });
}

interface SwapRequest {
  push: boolean;
  restore?: number | undefined;
  url: string;
}

async function swapDocument(ctx: NavigationContext, request: SwapRequest): Promise<boolean> {
  const { push, restore, url } = request;
  ctx.state.generation += 1;
  const mine = ctx.state.generation;
  document.body.setAttribute("aria-busy", "true");
  try {
    const html = await ctx.fetchHtml(url);
    if (mine !== ctx.state.generation) {
      return true;
    }
    const doc = new DOMParser().parseFromString(html, "text/html");
    sanitizeDocument(doc);
    document.title = doc.title;
    document.documentElement.lang = doc.documentElement.lang;
    for (const link of document.querySelectorAll('link[rel="alternate"][hreflang]')) {
      link.remove();
    }
    for (const link of doc.querySelectorAll('link[rel="alternate"][hreflang]')) {
      document.head.append(link.cloneNode());
    }
    document.body.replaceWith(doc.body);
    if (push) {
      globalThis.history.pushState(ctx.routes === undefined ? null : { kamskiScroll: 0 }, "", url);
    }
    ctx.state.currentMatch = matchFor(ctx, new URL(url, globalThis.location.href).pathname);
    scrollFor(url, push ? undefined : restore);
    ctx.remount(url);
    focusSwappedDocument(url, push);
    return true;
  } catch {
    return false;
  } finally {
    document.body.removeAttribute("aria-busy");
  }
}

function startClientNavigation(ctx: NavigationContext, request: SwapRequest): void {
  const { push, url } = request;
  if (push && ctx.routes !== undefined) {
    saveScroll();
  }
  swapDocument(ctx, request)
    .then((ok) => {
      if (!ok) {
        ctx.fallback(url);
      }
    })
    .catch((error: unknown) => {
      console.error(error);
    });
}

interface NavigationHandlers {
  onClick(event: MouseEvent): void;
  onNavigate(event: Event): void;
  onPopState(event: PopStateEvent): void;
  onPrefetch(event: Event): void;
  onScroll(): void;
}

function handleScroll(): void {
  if (scrollFromState(globalThis.history.state) !== globalThis.scrollY) {
    saveScroll();
  }
}

function createHandlers(ctx: NavigationContext): NavigationHandlers {
  const onClick = (event: MouseEvent): void => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const anchor = anchorOf(event);
    if (anchor === null) {
      return;
    }
    const url = new URL(anchor.href),
      here = globalThis.location;
    if (url.origin !== here.origin) {
      return;
    }
    if (url.pathname === here.pathname && url.search === here.search) {
      return;
    }
    const { decision, path, target } = resolveTarget(ctx, url);
    if (decision === "document") {
      return;
    }
    event.preventDefault();
    if (decision === "spa") {
      navigateSpa(ctx, {
        focus: true,
        match: target,
        mode: "push",
        url: path,
      });
    } else {
      startClientNavigation(ctx, { push: true, url: path });
    }
  };

  const onPrefetch = (event: Event): void => {
    if (ctx.renderer === null || ctx.state.currentMatch === null) {
      return;
    }
    const anchor = anchorOf(event);
    if (anchor === null) {
      return;
    }
    const url = new URL(anchor.href);
    if (url.origin !== globalThis.location.origin) {
      return;
    }
    const target = matchFor(ctx, url.pathname);
    if (target !== null && sameSpaScope(ctx.state.currentMatch, target)) {
      ctx.renderer.prefetch(target);
    }
  };

  const onPopState = (event: PopStateEvent): void => {
    const { decision, path, target } = resolveTarget(ctx, new URL(globalThis.location.href)),
      restore = scrollFromState(event.state);
    if (decision === "spa") {
      navigateSpa(ctx, {
        focus: true,
        match: target,
        mode: "pop",
        restore,
        url: path,
      });
    } else if (decision === "swap") {
      startClientNavigation(ctx, { push: false, restore, url: path });
    } else {
      ctx.fallback(path);
    }
  };

  const onNavigate = (event: Event): void => {
    event.preventDefault();
    const { detail } = event as CustomEvent<{ replace: boolean; url: string }>;
    const url = new URL(detail.url, globalThis.location.href);
    if (url.origin !== globalThis.location.origin) {
      ctx.fallback(url.href);
      return;
    }
    const { decision, path, target } = resolveTarget(ctx, url);
    if (decision === "spa") {
      navigateSpa(ctx, {
        focus: true,
        match: target,
        mode: detail.replace ? "replace" : "push",
        url: path,
      });
    } else if (decision === "swap" && !detail.replace) {
      startClientNavigation(ctx, { push: true, url: path });
    } else {
      ctx.fallback(path);
    }
  };

  return { onClick, onNavigate, onPopState, onPrefetch, onScroll: handleScroll };
}

function remountIslands(
  url: string,
  imageManifest: ImageManifest | undefined,
  fallback: NavigationFallback,
): void {
  import("./islands.ts")
    .then(async ({ mountIslands }) => {
      await mountIslands({ imageManifest });
    })
    .then(undefined, () => {
      fallback(url);
    });
}

function createContext(options?: ClientNavigationOptions): NavigationContext {
  const fallback =
      options?.fallback ??
      ((url: string): void => {
        globalThis.location.assign(url);
      }),
    root = document.querySelector("[data-kamski-client-root]"),
    ctx: NavigationContext = {
      fallback,
      fetchHtml: options?.fetchHtml ?? fetchNavigationHtml,
      i18n: options?.i18n,
      imageManifest: options?.imageManifest,
      lang: options?.lang ?? document.documentElement.lang,
      remount:
        options?.remount ??
        ((url: string): void => {
          remountIslands(url, options?.imageManifest, fallback);
        }),
      renderer:
        root === null
          ? null
          : createClientPageRenderer({
              defaultTitle: options?.title ?? document.title,
              imageManifest: options?.imageManifest,
              importModule: options?.importModule,
              pageMessages: options?.pageMessages,
              root,
            }),
      routes: options?.routes,
      state: { currentMatch: null, generation: 0 },
    };
  ctx.state.currentMatch = matchFor(ctx, globalThis.location.pathname);
  return ctx;
}

export function installClientNavigation(options?: ClientNavigationOptions): () => void {
  const ctx = createContext(options),
    { routes } = ctx;
  if (routes !== undefined && "scrollRestoration" in globalThis.history) {
    globalThis.history.scrollRestoration = "manual";
  }
  const handlers = createHandlers(ctx);
  document.addEventListener("click", handlers.onClick);
  document.addEventListener("pointerover", handlers.onPrefetch);
  document.addEventListener("focusin", handlers.onPrefetch);
  globalThis.addEventListener("popstate", handlers.onPopState);
  globalThis.addEventListener("kamski:navigate", handlers.onNavigate);
  if (routes !== undefined) {
    globalThis.addEventListener("scroll", handlers.onScroll, { passive: true });
  }
  const { currentMatch } = ctx.state;
  if (ctx.renderer !== null && currentMatch?.route.render === "client") {
    const here = globalThis.location;
    navigateSpa(ctx, {
      focus: false,
      initial: true,
      match: currentMatch,
      mode: "replace",
      url: `${here.pathname}${here.search}${here.hash}`,
    });
  }
  return (): void => {
    document.removeEventListener("click", handlers.onClick);
    document.removeEventListener("pointerover", handlers.onPrefetch);
    document.removeEventListener("focusin", handlers.onPrefetch);
    globalThis.removeEventListener("popstate", handlers.onPopState);
    globalThis.removeEventListener("kamski:navigate", handlers.onNavigate);
    globalThis.removeEventListener("scroll", handlers.onScroll);
    ctx.renderer?.dispose();
  };
}

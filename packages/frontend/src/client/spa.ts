import { h, render, type ComponentType, type VNode } from "preact";
import { ImageContext, type ImageManifest } from "../render/image.ts";
import { resolveClientLoadOutcome, type ClientLoadOutcome } from "../routing/load.ts";
import type { PageMeta } from "../routing/manifest.ts";
import { focusRendered } from "./navigation-dom.ts";
import { pageMessageText, type PageMessages } from "./page-messages.ts";
import { resolveMeta, resolveTitle, syncHead } from "./spa-head.ts";
import type { ClientRouteMatch } from "./route-table.ts";

export type { PageMessageKey, PageMessages } from "./page-messages.ts";

export interface ClientPageModule {
  default: ComponentType<Record<string, unknown>>;
  page?: {
    load?(context: {
      params: Record<string, string>;
      locale: string;
      pathname: string;
      searchParams: URLSearchParams;
      signal: AbortSignal;
    }): Promise<unknown>;
    loading?: ComponentType<Record<string, unknown>>;
    error?: ComponentType<Record<string, unknown>>;
    notFound?: ComponentType<Record<string, unknown>>;
    title?: string | ((props: Record<string, unknown>) => string);
    meta?: PageMeta | ((props: Record<string, unknown>) => PageMeta | undefined);
  };
  layouts?: readonly ClientLayoutDeclaration[];
}

export interface ClientLayoutDeclaration {
  loading?: ComponentType<Record<string, unknown>>;
  error?: ComponentType<Record<string, unknown>>;
  notFound?: ComponentType<Record<string, unknown>>;
}

export interface ClientPageRendererOptions {
  root: Element;
  defaultTitle: string;
  imageManifest?: ImageManifest | undefined;
  importModule?: ((src: string) => Promise<unknown>) | undefined;
  pageMessages?: PageMessages | undefined;
}

export interface ClientPageShowOptions {
  focus?: boolean;
  url: string;
  onRedirect(url: string): void;
}

export interface ClientPageRenderer {
  show(match: ClientRouteMatch, options: ClientPageShowOptions): Promise<void>;
  prefetch(match: ClientRouteMatch): void;
  dispose(): void;
}

function assertClientPageModule(value: unknown, src: string): ClientPageModule {
  if (typeof value !== "object" || value === null || !("default" in value)) {
    throw new TypeError(`client page module has no default export: ${src}`);
  }
  const mod = value as ClientPageModule;
  if (typeof mod.default !== "function") {
    throw new TypeError(`client page module default is not a component: ${src}`);
  }
  return mod;
}

function declaredComponent(
  mod: ClientPageModule | null,
  field: "loading" | "error" | "notFound",
): ComponentType<Record<string, unknown>> | undefined {
  const own = mod?.page?.[field];
  if (own !== undefined) {
    return own;
  }
  const layouts = mod?.layouts ?? [];
  for (let i = layouts.length - 1; i >= 0; i -= 1) {
    const layout = layouts[i] as ClientLayoutDeclaration;
    if (layout[field] !== undefined) {
      return layout[field];
    }
  }
  return undefined;
}

function renderWithManifest(
  node: VNode | null,
  root: Element,
  imageManifest: ImageManifest | undefined,
): void {
  render(
    node === null || imageManifest === undefined
      ? node
      : h(ImageContext.Provider, { value: imageManifest }, node),
    root,
  );
}

function renderDeclared(args: {
  root: Element;
  mod: ClientPageModule | null;
  field: "loading" | "error" | "notFound";
  props: Record<string, unknown>;
  imageManifest: ImageManifest | undefined;
}): boolean {
  const declared = declaredComponent(args.mod, args.field);
  if (declared === undefined) {
    return false;
  }
  try {
    renderWithManifest(h(declared, args.props), args.root, args.imageManifest);
    return true;
  } catch {
    render(null, args.root);
    return false;
  }
}

function renderLoadingFallback(
  root: Element,
  locale: string,
  pageMessages: PageMessages | undefined,
): void {
  render(h("p", { role: "status" }, pageMessageText(pageMessages, locale, "loading")), root);
}

function renderError(args: {
  root: Element;
  mod: ClientPageModule | null;
  match: ClientRouteMatch;
  error: unknown;
  imageManifest: ImageManifest | undefined;
  pageMessages: PageMessages | undefined;
  retry(): void;
}): void {
  const { error, match, mod, retry } = args;
  const props = {
    error,
    locale: match.locale,
    params: match.params,
    pathname: match.pathname,
    retry,
  };
  if (
    renderDeclared({
      field: "error",
      imageManifest: args.imageManifest,
      mod,
      props,
      root: args.root,
    })
  ) {
    return;
  }
  const loadFailedText = pageMessageText(args.pageMessages, match.locale, "loadFailed"),
    retryText = pageMessageText(args.pageMessages, match.locale, "retry");
  render(
    h(
      "div",
      { role: "alert" },
      h("p", null, loadFailedText),
      h("button", { onClick: retry, type: "button" }, retryText),
    ),
    args.root,
  );
}

async function loadOutcome(args: {
  match: ClientRouteMatch;
  mod: ClientPageModule;
  signal: AbortSignal;
  url: string;
}): Promise<ClientLoadOutcome> {
  const { match, mod, signal, url } = args;
  if (mod.page?.load === undefined) {
    return { kind: "props", props: {} };
  }
  const requestUrl = new URL(url, globalThis.location.href);
  return resolveClientLoadOutcome(
    match.route.pattern,
    await mod.page.load({
      locale: match.locale,
      params: match.params,
      pathname: match.pathname,
      searchParams: requestUrl.searchParams,
      signal,
    }),
  );
}

export function createClientPageRenderer(options: ClientPageRendererOptions): ClientPageRenderer {
  const importModule =
    options.importModule ??
    (async (src: string): Promise<unknown> => {
      const mod: unknown = await import(src);
      return mod;
    });
  let generation = 0;
  let controller: AbortController | null = null;
  const prefetched = new Set<string>();

  const show = async (
    match: ClientRouteMatch,
    showOptions: ClientPageShowOptions,
    retryCount = 0,
  ): Promise<void> => {
    generation += 1;
    const mine = generation;
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    const src = match.route.src as string;
    let mod: ClientPageModule | null = null;
    options.root.setAttribute("aria-busy", "true");
    renderLoadingFallback(options.root, match.locale, options.pageMessages);
    try {
      const imported = await importModule(retryCount === 0 ? src : `${src}?retry=${retryCount}`);
      if (mine !== generation) {
        return;
      }
      mod = assertClientPageModule(imported, src);
      const baseProps = {
        locale: match.locale,
        params: match.params,
        pathname: match.pathname,
      };
      if (
        !renderDeclared({
          field: "loading",
          imageManifest: options.imageManifest,
          mod,
          props: baseProps,
          root: options.root,
        })
      ) {
        renderLoadingFallback(options.root, match.locale, options.pageMessages);
      }
      const outcome = await loadOutcome({ match, mod, signal, url: showOptions.url });
      if (mine !== generation) {
        return;
      }
      if (outcome.kind === "redirect") {
        showOptions.onRedirect(outcome.url);
        return;
      }
      if (outcome.kind === "notfound") {
        syncHead(options.defaultTitle);
        if (
          !renderDeclared({
            field: "notFound",
            imageManifest: options.imageManifest,
            mod,
            props: baseProps,
            root: options.root,
          })
        ) {
          const notFoundText = pageMessageText(options.pageMessages, match.locale, "notFound");
          render(h("main", null, h("h1", null, notFoundText)), options.root);
        }
        if (showOptions.focus === true) {
          focusRendered(options.root, "page");
        }
        return;
      }
      const props = { ...outcome.props, ...baseProps };
      syncHead(
        resolveTitle(mod, props, options.defaultTitle),
        resolveMeta(mod, props, match.route.pattern),
      );
      renderWithManifest(h(mod.default, props), options.root, options.imageManifest);
      if (showOptions.focus === true) {
        focusRendered(options.root, "page");
      }
    } catch (error) {
      if (mine !== generation) {
        return;
      }
      renderError({
        error,
        imageManifest: options.imageManifest,
        pageMessages: options.pageMessages,
        root: options.root,
        match,
        mod,
        retry: () => {
          show(match, { ...showOptions, focus: true }, retryCount + 1).catch(
            (retryError: unknown) => {
              console.error(retryError);
            },
          );
        },
      });
      if (showOptions.focus === true) {
        focusRendered(options.root, "error");
      }
    } finally {
      if (mine === generation) {
        options.root.removeAttribute("aria-busy");
      }
    }
  };

  return {
    dispose: (): void => {
      generation += 1;
      controller?.abort();
      render(null, options.root);
    },
    prefetch: (match: ClientRouteMatch): void => {
      const src = match.route.src as string;
      if (prefetched.has(src)) {
        return;
      }
      prefetched.add(src);
      importModule(src).catch(() => {
        prefetched.delete(src);
      });
    },
    show: async (match, showOptions): Promise<void> => {
      await show(match, showOptions);
    },
  };
}

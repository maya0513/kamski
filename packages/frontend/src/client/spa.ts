import { h, render, type ComponentType } from "preact";
import { resolveClientLoadOutcome } from "../routing/load.ts";
import type { PageMeta } from "../routing/manifest.ts";
import type { ClientRouteMatch } from "./route-table.ts";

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
    title?: string | ((props: Record<string, unknown>) => string);
    meta?: PageMeta | ((props: Record<string, unknown>) => PageMeta | undefined);
  };
}

export interface ClientPageRendererOptions {
  root: Element;
  defaultTitle: string;
  importModule?: ((src: string) => Promise<unknown>) | undefined;
}

export interface ClientPageShowOptions {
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

function setMetaTag(
  selector: string,
  create: () => HTMLMetaElement,
  content: string | undefined,
): void {
  const existing = document.head.querySelector<HTMLMetaElement>(selector);
  if (content === undefined) {
    existing?.remove();
    return;
  }
  const tag = existing ?? create();
  tag.setAttribute("content", content);
  if (existing === null) {
    document.head.append(tag);
  }
}

function syncHead(title: string, meta?: PageMeta): void {
  document.title = title;
  setMetaTag(
    'meta[name="description"]',
    () => {
      const tag = document.createElement("meta");
      tag.setAttribute("name", "description");
      return tag;
    },
    meta?.description,
  );
  setMetaTag(
    'meta[property="og:title"]',
    () => {
      const tag = document.createElement("meta");
      tag.setAttribute("property", "og:title");
      return tag;
    },
    meta === undefined ? undefined : title,
  );
  setMetaTag(
    'meta[property="og:description"]',
    () => {
      const tag = document.createElement("meta");
      tag.setAttribute("property", "og:description");
      return tag;
    },
    meta?.description,
  );
  setMetaTag(
    'meta[property="og:image"]',
    () => {
      const tag = document.createElement("meta");
      tag.setAttribute("property", "og:image");
      return tag;
    },
    meta?.image !== undefined && /^(?:https?:\/\/|\/)/u.test(meta.image) ? meta.image : undefined,
  );
}

function resolveTitle(
  mod: ClientPageModule,
  props: Record<string, unknown>,
  fallback: string,
): string {
  const pattern = props.pathname as string;
  const { title } = mod.page ?? {};
  if (title === undefined) {
    return fallback;
  }
  const resolved: unknown = typeof title === "string" ? title : title(props);
  if (typeof resolved !== "string") {
    throw new TypeError(`page ${pattern} title function must return a string`);
  }
  return resolved;
}

function resolveMeta(
  mod: ClientPageModule,
  props: Record<string, unknown>,
  pattern: string,
): PageMeta | undefined {
  const { meta } = mod.page ?? {};
  const resolved: unknown = typeof meta === "function" ? meta(props) : meta;
  if (resolved === undefined) {
    return undefined;
  }
  if (typeof resolved !== "object" || resolved === null || Array.isArray(resolved)) {
    throw new TypeError(`page ${pattern}: meta must be an object`);
  }
  const record = resolved as Record<string, unknown>,
    out: PageMeta = {};
  for (const [key, field] of Object.entries(record)) {
    if (key !== "description" && key !== "image") {
      throw new TypeError(`page ${pattern}: unknown meta field "${key}"`);
    }
    if (field !== undefined && typeof field !== "string") {
      throw new TypeError(`page ${pattern}: meta.${key} must be a string`);
    }
    if (field !== undefined) {
      out[key] = field;
    }
  }
  return out;
}

function renderError(args: {
  root: Element;
  mod: ClientPageModule | null;
  match: ClientRouteMatch;
  error: unknown;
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
  const declared = mod?.page?.error;
  if (declared !== undefined) {
    try {
      render(h(declared, props), args.root);
      return;
    } catch {
      render(null, args.root);
    }
  }
  render(
    h(
      "div",
      { role: "alert" },
      h("p", null, "This page could not be loaded."),
      h("button", { onClick: retry, type: "button" }, "Retry"),
    ),
    args.root,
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
      const loading = mod.page?.loading;
      if (loading === undefined) {
        render(null, options.root);
      } else {
        try {
          render(h(loading, baseProps), options.root);
        } catch {
          render(null, options.root);
        }
      }
      const url = new URL(showOptions.url, globalThis.location.href);
      const outcome =
        mod.page?.load === undefined
          ? { kind: "props" as const, props: {} }
          : resolveClientLoadOutcome(
              match.route.pattern,
              await mod.page.load({
                locale: match.locale,
                params: match.params,
                pathname: match.pathname,
                searchParams: url.searchParams,
                signal,
              }),
            );
      if (mine !== generation) {
        return;
      }
      if (outcome.kind === "redirect") {
        showOptions.onRedirect(outcome.url);
        return;
      }
      if (outcome.kind === "notfound") {
        syncHead(options.defaultTitle);
        render(h("div", null, h("p", null, "not found")), options.root);
        return;
      }
      const props = { ...outcome.props, ...baseProps };
      const headProps = { ...outcome.props, locale: match.locale, pathname: match.pathname };
      syncHead(
        resolveTitle(mod, headProps, options.defaultTitle),
        resolveMeta(mod, headProps, match.route.pattern),
      );
      render(h(mod.default, props), options.root);
    } catch (error) {
      if (mine !== generation) {
        return;
      }
      renderError({
        error,
        root: options.root,
        match,
        mod,
        retry: () => {
          show(match, showOptions, retryCount + 1).catch((retryError: unknown) => {
            console.error(retryError);
          });
        },
      });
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

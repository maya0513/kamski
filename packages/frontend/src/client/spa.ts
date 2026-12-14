import { h, render, type ComponentType, type VNode } from "preact";
import { ImageContext, type ImageManifest } from "../render/image.ts";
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

interface MetaTagSpec {
  attrName: string;
  attrValue: string;
  selector: string;
}

const DESCRIPTION_META: MetaTagSpec = {
    attrName: "name",
    attrValue: "description",
    selector: 'meta[name="description"]',
  },
  OG_TITLE_META: MetaTagSpec = {
    attrName: "property",
    attrValue: "og:title",
    selector: 'meta[property="og:title"]',
  },
  OG_DESCRIPTION_META: MetaTagSpec = {
    attrName: "property",
    attrValue: "og:description",
    selector: 'meta[property="og:description"]',
  },
  OG_IMAGE_META: MetaTagSpec = {
    attrName: "property",
    attrValue: "og:image",
    selector: 'meta[property="og:image"]',
  };

function setMetaTag(spec: MetaTagSpec, content: string | undefined): void {
  const existing = document.head.querySelector<HTMLMetaElement>(spec.selector);
  if (content === undefined) {
    existing?.remove();
    return;
  }
  if (existing === null) {
    const tag = document.createElement("meta");
    tag.setAttribute(spec.attrName, spec.attrValue);
    tag.setAttribute("content", content);
    document.head.append(tag);
  } else if (existing.getAttribute("content") !== content) {
    existing.setAttribute("content", content);
  }
}

function syncHead(title: string, meta?: PageMeta): void {
  document.title = title;
  setMetaTag(DESCRIPTION_META, meta?.description);
  setMetaTag(OG_TITLE_META, meta === undefined ? undefined : title);
  setMetaTag(OG_DESCRIPTION_META, meta?.description);
  setMetaTag(
    OG_IMAGE_META,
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
  for (const key of Object.keys(record)) {
    const field = record[key];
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

function renderError(args: {
  root: Element;
  mod: ClientPageModule | null;
  match: ClientRouteMatch;
  error: unknown;
  imageManifest: ImageManifest | undefined;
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
      if (
        !renderDeclared({
          field: "loading",
          imageManifest: options.imageManifest,
          mod,
          props: baseProps,
          root: options.root,
        })
      ) {
        render(null, options.root);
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
        if (
          renderDeclared({
            field: "notFound",
            imageManifest: options.imageManifest,
            mod,
            props: baseProps,
            root: options.root,
          })
        ) {
          return;
        }
        render(h("div", null, h("p", null, "not found")), options.root);
        return;
      }
      const props = { ...outcome.props, ...baseProps };
      syncHead(
        resolveTitle(mod, props, options.defaultTitle),
        resolveMeta(mod, props, match.route.pattern),
      );
      renderWithManifest(h(mod.default, props), options.root, options.imageManifest);
    } catch (error) {
      if (mine !== generation) {
        return;
      }
      renderError({
        error,
        imageManifest: options.imageManifest,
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

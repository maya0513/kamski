import { h, render, type ComponentType, type VNode } from "preact";
import { isRecord } from "../config-helpers.ts";
import { ImageContext, type ImageManifest } from "../render/image.ts";
import type { ImportModule } from "./import-module.ts";
import { pageMessageText, type PageMessages } from "./page-messages.ts";
import type { PrefetchEntry } from "./prefetch.ts";
import type { ClientRouteMatch } from "./route-table.ts";

export interface ClientPageRendererOptions {
  defaultTitle?: string | undefined;
  imageManifest?: ImageManifest | undefined;
  importModule?: ImportModule | undefined;
  pageMessages?: PageMessages | undefined;
  root: Element;
}

export interface ShowOptions {
  focus?: boolean | undefined;
  initial?: boolean | undefined;
  onRedirect(url: string): void;
  url: string;
}

export interface ClientPageRenderer {
  dispose(): void;
  prefetch(match: ClientRouteMatch, url: string, freshMs: number): void;
  show(match: ClientRouteMatch, options: ShowOptions): Promise<void>;
}

export interface StateDeclaration {
  error?: ComponentType<Record<string, unknown>> | undefined;
  loading?: ComponentType<Record<string, unknown>> | undefined;
  notFound?: ComponentType<Record<string, unknown>> | undefined;
}

export interface PageModule {
  default: ComponentType<Record<string, unknown>>;
  layouts: StateDeclaration[];
  page: Record<string, unknown>;
}

export interface RendererState {
  controller: AbortController | null;
  generation: number;
  importModule: ImportModule;
  options: ClientPageRendererOptions;
  pending: Map<string, Promise<PageModule>>;
  prefetched: Map<string, PrefetchEntry<Record<string, unknown>>>;
  prefetching: Set<string>;
  resolved: Map<string, PageModule>;
  retries: Map<string, number>;
}

function isComponentType(value: unknown): value is ComponentType<Record<string, unknown>> {
  return typeof value === "function";
}

function isStateDeclaration(value: unknown): value is StateDeclaration {
  return isRecord(value);
}

function parseModule(value: unknown): PageModule {
  if (!isRecord(value) || !isComponentType(value.default)) {
    throw new Error("client page module must default-export a component");
  }
  return {
    default: value.default,
    layouts: Array.isArray(value.layouts) ? value.layouts.filter(isStateDeclaration) : [],
    page: isRecord(value.page) ? value.page : {},
  };
}

async function fetchModule(state: RendererState, src: string): Promise<PageModule> {
  try {
    const mod = parseModule(await state.importModule(src));
    state.resolved.set(src, mod);
    return mod;
  } finally {
    state.pending.delete(src);
  }
}

export async function loadModule(state: RendererState, src: string): Promise<PageModule> {
  const cached = state.resolved.get(src);
  if (cached !== undefined) {
    return cached;
  }
  let promise = state.pending.get(src);
  if (promise === undefined) {
    promise = fetchModule(state, src);
    state.pending.set(src, promise);
  }
  const mod = await promise;
  return mod;
}

export function draw(state: RendererState, vnode: VNode): void {
  render(
    h(ImageContext.Provider, { value: state.options.imageManifest ?? null }, vnode),
    state.options.root,
  );
}

export function text(
  state: RendererState,
  locale: string,
  key: "loadFailed" | "loading" | "notFound" | "retry",
): string {
  return pageMessageText(state.options.pageMessages, locale, key);
}

export function drawLoading(state: RendererState, locale: string): void {
  draw(state, h("p", { role: "status" }, text(state, locale, "loading")));
}

export function declared(
  mod: PageModule,
  key: "error" | "loading" | "notFound",
): ComponentType<Record<string, unknown>> | undefined {
  const fromPage = mod.page[key];
  if (isComponentType(fromPage)) {
    return fromPage;
  }
  for (const layout of [...mod.layouts].toReversed()) {
    if (typeof layout[key] === "function") {
      return layout[key];
    }
  }
  return undefined;
}

export function focusRoot(state: RendererState): void {
  const heading = state.options.root.querySelector<HTMLElement>("h1"),
    { root } = state.options,
    target = heading ?? (root instanceof HTMLElement ? root : null);
  if (target === null) {
    return;
  }
  if (!target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1");
  }
  target.focus();
}

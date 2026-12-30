import { fireAndForget } from "../fire-and-forget.ts";
import { h, render } from "preact";
import { resolveClientLoadOutcome } from "../routing/load.ts";
import { validatePageInput } from "../routing/page-input.ts";
import { assertPageMeta, type PageMeta } from "../routing/page-meta.ts";
import { resolvePageMeta, resolvePageTitle } from "../routing/page-head.ts";
import { freshPrefetch } from "./prefetch.ts";
import { callLoad, prefetchPage, type ValidatedInput } from "./spa-prefetch.ts";
import type { ClientRouteMatch } from "./route-table.ts";
import { syncHead } from "./spa-head.ts";
import {
  declared,
  draw,
  drawLoading,
  focusRoot,
  loadModule,
  text,
  type ClientPageRenderer,
  type ClientPageRendererOptions,
  type PageModule,
  type RendererState,
  type ShowOptions,
} from "./spa-module.ts";

export type { ClientPageRenderer, ClientPageRendererOptions, ShowOptions } from "./spa-module.ts";

interface ShowContext {
  finish(): void;
  gen: number;
  keepShell: boolean;
  match: ClientRouteMatch;
  options: ShowOptions;
  signal: AbortSignal;
  src: string;
  state: RendererState;
}

function retryShow(ctx: ShowContext, fresh: boolean): void {
  const { match, options, src, state } = ctx;
  let target = match;
  if (fresh) {
    const count = (state.retries.get(src) ?? 0) + 1;
    state.retries.set(src, count);
    state.resolved.delete(src);
    state.pending.delete(src);
    target = { ...match, route: { ...match.route, src: `${src}?retry=${count}` } };
  }
  fireAndForget(
    showPage(state, target, { ...options, focus: true, initial: false }).catch((error: unknown) => {
      console.error(error);
    }),
  );
}

function drawDeclaredError(args: {
  ctx: ShowContext;
  error: unknown;
  fresh: boolean;
  mod?: PageModule | undefined;
}): boolean {
  const { ctx, error, fresh, mod } = args;
  const component = mod === undefined ? undefined : declared(mod, "error");
  if (component === undefined) {
    return false;
  }
  try {
    draw(
      ctx.state,
      h(component, {
        error,
        locale: ctx.match.locale,
        params: ctx.match.params,
        pathname: ctx.match.pathname,
        retry: () => {
          retryShow(ctx, fresh);
        },
      }),
    );
    return true;
  } catch {
    return false;
  }
}

function drawDefaultError(ctx: ShowContext, fresh: boolean): void {
  const failed = text(ctx.state, ctx.match.locale, "loadFailed"),
    retryLabel = text(ctx.state, ctx.match.locale, "retry"),
    button = h(
      "button",
      {
        onClick: () => {
          retryShow(ctx, fresh);
        },
        type: "button",
      },
      retryLabel,
    );
  draw(ctx.state, h("div", { role: "alert", tabIndex: -1 }, h("p", null, failed), button));
}

function focusError(ctx: ShowContext): void {
  if (ctx.options.focus === true) {
    const alert = ctx.state.options.root.querySelector<HTMLElement>('[role="alert"]');
    if (alert === null) {
      focusRoot(ctx.state);
    } else {
      if (!alert.hasAttribute("tabindex")) {
        alert.setAttribute("tabindex", "-1");
      }
      alert.focus();
    }
  }
}

function drawError(args: {
  ctx: ShowContext;
  error: unknown;
  fresh: boolean;
  mod?: PageModule | undefined;
}): void {
  const { ctx, fresh } = args;
  ctx.finish();
  if (!drawDeclaredError(args)) {
    drawDefaultError(ctx, fresh);
  }
  focusError(ctx);
}

function drawDeclaredLoading(ctx: ShowContext, mod: PageModule): void {
  const loading = declared(mod, "loading");
  if (loading === undefined) {
    drawLoading(ctx.state, ctx.match.locale);
    return;
  }
  try {
    draw(
      ctx.state,
      h(loading, {
        locale: ctx.match.locale,
        params: ctx.match.params,
        pathname: ctx.match.pathname,
      }),
    );
  } catch {
    drawLoading(ctx.state, ctx.match.locale);
  }
}

function drawNotFound(ctx: ShowContext, mod: PageModule): void {
  const component = declared(mod, "notFound");
  let drawn = false;
  if (component !== undefined) {
    try {
      draw(
        ctx.state,
        h(component, {
          locale: ctx.match.locale,
          params: ctx.match.params,
          pathname: ctx.match.pathname,
        }),
      );
      drawn = true;
    } catch {
      drawn = false;
    }
  }
  if (!drawn) {
    draw(ctx.state, h("h1", null, text(ctx.state, ctx.match.locale, "notFound")));
  }
  syncHead(ctx.state.options.defaultTitle ?? document.title, undefined, ctx.match.pathname);
  ctx.finish();
  if (ctx.options.focus === true) {
    focusRoot(ctx.state);
  }
}

async function loadProps(
  ctx: ShowContext,
  mod: PageModule,
  input: ValidatedInput,
): Promise<Record<string, unknown> | null> {
  const { load } = mod.page;
  if (typeof load !== "function") {
    return {};
  }
  const { search } = new URL(ctx.options.url, globalThis.location.href);
  const retained = freshPrefetch(ctx.state.prefetched, `${ctx.match.pathname}${search}`);
  if (retained !== undefined) {
    return retained;
  }
  const result: unknown = await callLoad({ input, match: ctx.match, mod, signal: ctx.signal });
  if (ctx.gen !== ctx.state.generation) {
    return null;
  }
  const outcome = resolveClientLoadOutcome(ctx.match.route.pattern, result);
  if (outcome.kind === "redirect") {
    ctx.finish();
    ctx.options.onRedirect(outcome.url);
    return null;
  }
  if (outcome.kind === "notfound") {
    drawNotFound(ctx, mod);
    return null;
  }
  return outcome.props;
}

function drawPage(args: {
  ctx: ShowContext;
  input: ValidatedInput;
  mod: PageModule;
  props: Record<string, unknown>;
}): void {
  const { ctx, input, mod, props } = args;
  const pageProps = {
      ...props,
      locale: ctx.match.locale,
      params: input.params,
      pathname: ctx.match.pathname,
      searchParams: input.searchParams,
    },
    title = resolvePageTitle({
      fallback: ctx.state.options.defaultTitle ?? document.title,
      mod: mod.page,
      pattern: ctx.match.pathname,
      props: pageProps,
    });
  let meta: PageMeta | undefined = resolvePageMeta({
    mod: mod.page,
    pattern: ctx.match.route.pattern,
    props: pageProps,
  });
  if (meta !== undefined) {
    meta = assertPageMeta(meta, `page ${ctx.match.route.pattern}:`);
  }
  draw(ctx.state, h(mod.default, pageProps));
  syncHead(title, meta, ctx.match.pathname);
  ctx.finish();
  if (ctx.options.focus === true) {
    focusRoot(ctx.state);
  }
}

async function showLoaded(ctx: ShowContext, mod: PageModule): Promise<void> {
  try {
    const { search } = new URL(ctx.options.url, globalThis.location.href);
    const input = validatePageInput(mod.page, ctx.match.params, search);
    if (input.kind === "notfound") {
      drawNotFound(ctx, mod);
      return;
    }
    if (input.kind === "invalid") {
      const error = Object.assign(new Error("searchParams do not match the page declaration"), {
        issues: input.issues,
      });
      drawError({ ctx, error, fresh: false, mod });
      return;
    }
    const props = await loadProps(ctx, mod, input);
    if (props !== null) {
      drawPage({ ctx, input, mod, props });
    }
  } catch (error) {
    if (ctx.gen === ctx.state.generation) {
      drawError({ ctx, error, fresh: false, mod });
    }
  }
}

async function loadShowModule(
  ctx: ShowContext,
  cached: PageModule | undefined,
): Promise<PageModule | null> {
  try {
    if (!ctx.keepShell && cached === undefined) {
      drawLoading(ctx.state, ctx.match.locale);
    } else if (!ctx.keepShell && typeof cached?.page.load === "function") {
      drawDeclaredLoading(ctx, cached);
    }
    return await loadModule(ctx.state, ctx.src);
  } catch (error) {
    if (ctx.gen === ctx.state.generation) {
      drawError({ ctx, error, fresh: true });
    }
    return null;
  }
}

async function showPage(
  state: RendererState,
  match: ClientRouteMatch,
  options: ShowOptions,
): Promise<void> {
  state.generation += 1;
  const gen = state.generation;
  state.controller?.abort();
  state.controller = new AbortController();
  const ctx: ShowContext = {
    finish(): void {
      if (gen === state.generation) {
        state.options.root.removeAttribute("aria-busy");
      }
    },
    gen,
    keepShell: options.initial === true && state.options.root.childNodes.length > 0,
    match,
    options,
    signal: state.controller.signal,
    src: match.route.src ?? "",
    state,
  };
  state.options.root.setAttribute("aria-busy", "true");
  const cached = state.resolved.get(ctx.src),
    mod = await loadShowModule(ctx, cached);
  if (mod === null) {
    return;
  }
  if (gen !== state.generation) {
    return;
  }
  if (typeof mod.page.load === "function" && !ctx.keepShell && cached === undefined) {
    const loading = declared(mod, "loading");
    if (loading !== undefined) {
      drawDeclaredLoading(ctx, mod);
    }
  }
  await showLoaded(ctx, mod);
}

export function createClientPageRenderer(options: ClientPageRendererOptions): ClientPageRenderer {
  const state: RendererState = {
    controller: null,
    generation: 0,
    importModule:
      options.importModule ??
      (async (src): Promise<unknown> => {
        const mod: unknown = await import(src);
        return mod;
      }),
    options,
    pending: new Map(),
    prefetched: new Map(),
    prefetching: new Set(),
    resolved: new Map(),
    retries: new Map(),
  };
  return {
    dispose(): void {
      state.prefetched.clear();
      state.generation += 1;
      state.controller?.abort();
      render(null, options.root);
      options.root.removeAttribute("aria-busy");
    },
    prefetch(match: ClientRouteMatch, url: string, freshMs: number): void {
      fireAndForget(prefetchPage({ freshMs, match, state, url }));
    },
    async show(match: ClientRouteMatch, showOptions: ShowOptions): Promise<void> {
      await showPage(state, match, showOptions);
    },
  };
}

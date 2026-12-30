import { resolveClientLoadOutcome } from "../routing/load.ts";
import { validatePageInput } from "../routing/page-input.ts";
import { beginPrefetchCapture, prefetchEpoch, retainPrefetch } from "./prefetch.ts";
import type { ClientRouteMatch } from "./route-table.ts";
import { loadModule, type PageModule, type RendererState } from "./spa-module.ts";

export interface ValidatedInput {
  params: Record<string, unknown>;
  searchParams: Record<string, unknown>;
}

export async function callLoad(args: {
  input: ValidatedInput;
  match: ClientRouteMatch;
  mod: PageModule;
  signal: AbortSignal;
}): Promise<unknown> {
  const { input, match, mod, signal } = args;
  const { load } = mod.page;
  const result: unknown = await (load as (context: Record<string, unknown>) => Promise<unknown>)({
    locale: match.locale,
    params: input.params,
    pathname: match.pathname,
    searchParams: input.searchParams,
    signal,
  });
  return result;
}

export async function prefetchPage(args: {
  freshMs: number;
  match: ClientRouteMatch;
  state: RendererState;
  url: string;
}): Promise<void> {
  const { freshMs, match, state, url } = args;
  const { search } = new URL(url, globalThis.location.href);
  const key = `${match.pathname}${search}`;
  if (state.prefetching.has(key)) {
    return;
  }
  const existing = state.prefetched.get(key);
  if (existing !== undefined && existing.expires > Date.now()) {
    return;
  }
  state.prefetched.delete(key);
  state.prefetching.add(key);
  const startedEpoch = prefetchEpoch();
  try {
    const mod = await loadModule(state, match.route.src ?? "");
    const input = validatePageInput(mod.page, match.params, search);
    if (input.kind !== "ok" || typeof mod.page.load !== "function") {
      if (input.kind === "ok") {
        retainPrefetch({ freshMs, key, startedEpoch, store: state.prefetched, value: {} });
      }
      return;
    }
    const capture = beginPrefetchCapture();
    let result: unknown = null;
    try {
      result = await callLoad({ input, match, mod, signal: new AbortController().signal });
    } catch {
      capture.finish();
      return;
    }
    const clean = capture.finish();
    const outcome = resolveClientLoadOutcome(match.route.pattern, result);
    if (clean && outcome.kind === "props") {
      retainPrefetch({ freshMs, key, startedEpoch, store: state.prefetched, value: outcome.props });
    }
  } catch {
    state.prefetched.delete(key);
  } finally {
    state.prefetching.delete(key);
  }
}

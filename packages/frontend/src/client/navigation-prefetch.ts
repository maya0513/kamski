import { fireAndForget } from "../fire-and-forget.ts";
import { prefetchFreshMs } from "../routing/prefetch.ts";
import { fetchNavigationPage, type NavigationDecision } from "./navigation-dom.ts";
import { prefetchEpoch, retainPrefetch, type PrefetchEntry } from "./prefetch.ts";
import type { ClientRouteMatch } from "./route-table.ts";
import type { ClientPageRenderer } from "./spa.ts";

export interface SwapPrefetchStore {
  prefetchedSwap: Map<string, PrefetchEntry<string>>;
  prefetchingSwap: Set<string>;
}

async function prefetchSwap(
  store: SwapPrefetchStore,
  path: string,
  freshMs: number,
): Promise<void> {
  if (store.prefetchingSwap.has(path)) {
    return;
  }
  const existing = store.prefetchedSwap.get(path);
  if (existing !== undefined && existing.expires > Date.now()) {
    return;
  }
  store.prefetchedSwap.delete(path);
  store.prefetchingSwap.add(path);
  const startedEpoch = prefetchEpoch();
  try {
    const page = await fetchNavigationPage(path);
    if (page.cacheable) {
      retainPrefetch({
        freshMs,
        key: path,
        startedEpoch,
        store: store.prefetchedSwap,
        value: page.html,
      });
    }
  } catch {
    store.prefetchedSwap.delete(path);
  } finally {
    store.prefetchingSwap.delete(path);
  }
}

export function intentPrefetch(args: {
  canFetchSwap: boolean;
  decision: NavigationDecision;
  path: string;
  renderer: ClientPageRenderer | undefined;
  store: SwapPrefetchStore;
  target: ClientRouteMatch;
}): void {
  const { canFetchSwap, decision, path, renderer, store, target } = args;
  const declared = target.route.prefetch;
  if (declared === undefined) {
    return;
  }
  const freshMs = prefetchFreshMs(declared.freshFor);
  if (freshMs === null) {
    return;
  }
  if (decision === "spa") {
    renderer?.prefetch(target, path, freshMs);
  } else if (decision === "swap" && canFetchSwap) {
    fireAndForget(prefetchSwap(store, path, freshMs));
  }
}

import { createContext, Fragment, h, type ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import { renderToString } from "preact-render-to-string";
import { escapeAttr } from "../escape.ts";
import type { RuntimeStreamResult } from "../routing/runtime-result.ts";
import { ImageContext, type ImageManifest } from "./image.ts";
import {
  createIslandCollector,
  IslandCollectorContext,
  type IslandCollector,
  type IslandDefinitionLike,
  type IslandInfo,
  type IslandInstance,
} from "./island.ts";
import type { RenderedPage } from "./render.ts";
import { ClientEnvContext, type ClientEnvValues } from "../client/client-env.ts";

export type AsyncBoundaryTask = () => Promise<ComponentChildren>;

export interface AsyncBoundaryProps {
  children: AsyncBoundaryTask;
  errorFallback?: ComponentChildren | ((error: unknown) => ComponentChildren) | undefined;
  fallback?: ComponentChildren | undefined;
}

interface Boundary {
  errorFallback: AsyncBoundaryProps["errorFallback"];
  fallbackIds: number[];
  generation: number;
  id: number;
  promise: Promise<ComponentChildren>;
  settled: boolean;
}

interface StreamContext {
  clientEnv: ClientEnvValues | null;
  collector: BoundaryCollector;
  fallbackOf: number | null;
  generation: number;
  imageManifest: ImageManifest | null;
  islands: IslandCollector;
}

interface BoundaryCollector {
  boundaries: Boundary[];
  discarded: Set<number>;
  register(boundary: Omit<Boundary, "fallbackIds" | "id" | "settled">): Boundary;
}

function createBoundaryCollector(): BoundaryCollector {
  const boundaries: Boundary[] = [];
  return {
    boundaries,
    discarded: new Set<number>(),
    register(boundary): Boundary {
      const entry: Boundary = {
        ...boundary,
        fallbackIds: [],
        id: boundaries.length,
        settled: false,
      };
      boundaries.push(entry);
      entry.promise.then(
        () => {
          entry.settled = true;
        },
        () => {
          entry.settled = true;
        },
      );
      return entry;
    },
  };
}

const AsyncContext = createContext<StreamContext | null>(null);
const MAX_GENERATION = 100;

function renderNode(node: ComponentChildren, context: StreamContext): string {
  const asyncTree = h(AsyncContext.Provider, { value: context }, node),
    imageTree = h(ImageContext.Provider, { value: context.imageManifest }, asyncTree),
    islandTree = h(IslandCollectorContext.Provider, { value: context.islands }, imageTree),
    tree = h(ClientEnvContext.Provider, { value: context.clientEnv }, islandTree);
  return renderToString(tree);
}

export function AsyncBoundary(props: AsyncBoundaryProps): ComponentChildren {
  const context = useContext(AsyncContext);
  if (typeof props.children !== "function") {
    throw new TypeError(
      "AsyncBoundary children must be a function returning a promise (the async task)",
    );
  }
  if (context === null) {
    return h(Fragment, null, props.fallback ?? null);
  }
  const task = props.children,
    boundary = context.collector.register({
      errorFallback: props.errorFallback,
      generation: context.generation,
      promise:
        context.generation > MAX_GENERATION
          ? Promise.reject(new Error(`async boundary nesting exceeded ${MAX_GENERATION} levels`))
          : Promise.resolve().then(task),
    });
  if (context.fallbackOf !== null) {
    context.collector.boundaries[context.fallbackOf]?.fallbackIds.push(boundary.id);
  }
  const fallbackHtml = renderNode(props.fallback ?? null, {
    ...context,
    fallbackOf: boundary.id,
  });
  return h(Fragment, null, [
    h("span", { "data-kamski-async-start": String(boundary.id), hidden: true }),
    h("span", { dangerouslySetInnerHTML: { __html: fallbackHtml } }),
    h("span", { "data-kamski-async-end": String(boundary.id), hidden: true }),
  ]);
}

export function asyncSwap(id: number): void {
  const source = document.querySelector(`[id="kamski-async-src-${id}"]`);
  if (source === null) {
    return;
  }
  const start = document.querySelector(`[data-kamski-async-start="${id}"]`),
    startParent = start?.parentNode ?? null;
  if (start === null || startParent === null) {
    source.remove();
    return;
  }
  const end = document.querySelector(`[data-kamski-async-end="${id}"]`),
    parent = startParent;
  let node: ChildNode | null = start;
  while (node !== null && node !== end) {
    const next: ChildNode | null = node.nextSibling;
    node.remove();
    node = next;
  }
  if (end === null) {
    while (source.firstChild !== null) {
      parent.append(source.firstChild);
    }
  } else {
    const anchor = document.createComment("");
    end.parentNode?.insertBefore(anchor, end);
    end.remove();
    while (source.firstChild !== null) {
      anchor.parentNode?.insertBefore(source.firstChild, anchor);
    }
    anchor.remove();
  }
  source.remove();
}

export const ASYNC_SWAP_SCRIPT = `<script>globalThis.__kamskiAsync=${asyncSwap.toString()}</script>`;

export interface StreamRenderOptions {
  clientEnv?: ClientEnvValues | undefined;
  imageManifest?: ImageManifest | undefined;
  islandInfo?: Map<object, IslandInfo> | undefined;
  scriptNonce?: string | undefined;
}

function createContextFor(options: StreamRenderOptions): StreamContext {
  return {
    clientEnv: options.clientEnv ?? null,
    collector: createBoundaryCollector(),
    fallbackOf: null,
    generation: 0,
    imageManifest: options.imageManifest ?? null,
    islands: createIslandCollector((definition: IslandDefinitionLike) =>
      options.islandInfo?.get(definition),
    ),
  };
}

async function boundaryHtml(boundary: Boundary, context: StreamContext): Promise<string> {
  for (const fallbackId of boundary.fallbackIds) {
    context.collector.discarded.add(fallbackId);
  }
  try {
    const content = await boundary.promise;
    return renderNode(content, {
      ...context,
      fallbackOf: null,
      generation: boundary.generation + 1,
    });
  } catch (error) {
    if (boundary.errorFallback === undefined) {
      return `<div data-kamski-async-error="${boundary.id}">internal error</div>`;
    }
    const fallback =
      typeof boundary.errorFallback === "function"
        ? (boundary.errorFallback as (error: unknown) => ComponentChildren)(error)
        : boundary.errorFallback;
    return renderNode(fallback, {
      ...context,
      fallbackOf: null,
      generation: boundary.generation + 1,
    });
  }
}

export async function renderPageResolved(
  node: ComponentChildren,
  options: StreamRenderOptions = {},
): Promise<RenderedPage> {
  const context = createContextFor(options);
  let bodyHtml = renderNode(node, context);
  const processed = new Set<number>();
  for (;;) {
    const pending = context.collector.boundaries.filter(
      (boundary) => !processed.has(boundary.id) && !context.collector.discarded.has(boundary.id),
    );
    if (pending.length === 0) {
      break;
    }
    for (const boundary of pending) {
      processed.add(boundary.id);
      const html = await boundaryHtml(boundary, context),
        pattern = new RegExp(
          `<span data-kamski-async-start="${boundary.id}" hidden></span>[\\s\\S]*?<span data-kamski-async-end="${boundary.id}" hidden>`,
          "u",
        );
      bodyHtml = bodyHtml.replace(pattern, () => html);
    }
  }
  return { bodyHtml, islands: context.islands.instances };
}

function swapScript(nonce: string | undefined): string {
  return nonce === undefined
    ? ASYNC_SWAP_SCRIPT
    : `<script nonce="${escapeAttr(nonce)}">globalThis.__kamskiAsync=${asyncSwap.toString()}</script>`;
}

export async function* renderPageStream(
  node: ComponentChildren,
  options: StreamRenderOptions = {},
): AsyncGenerator<string, IslandInstance[], undefined> {
  const context = createContextFor(options),
    shell = renderNode(node, context);
  if (context.collector.boundaries.length === 0) {
    yield shell;
    return context.islands.instances;
  }
  yield shell + swapScript(options.scriptNonce);
  const processed = new Set<number>();
  for (;;) {
    const pending = context.collector.boundaries.filter(
      (boundary) => !processed.has(boundary.id) && !context.collector.discarded.has(boundary.id),
    );
    if (pending.length === 0) {
      break;
    }
    await Promise.race(
      pending.map(async (boundary) => {
        await boundary.promise.catch(() => null);
      }),
    );
    await Promise.resolve();
    const settled = pending.filter((boundary) => boundary.settled).toSorted((a, b) => a.id - b.id);
    const ready = settled;
    let chunk = "";
    for (const boundary of ready) {
      processed.add(boundary.id);
      const html = await boundaryHtml(boundary, context),
        nonce =
          options.scriptNonce === undefined ? "" : ` nonce="${escapeAttr(options.scriptNonce)}"`;
      chunk += `<div hidden id="kamski-async-src-${boundary.id}">${html}</div><script${nonce}>globalThis.__kamskiAsync(${boundary.id})</script>`;
    }
    yield chunk;
  }
  return context.islands.instances;
}

export async function collectStreamResult(result: RuntimeStreamResult): Promise<{
  alternates: RuntimeStreamResult["alternates"];
  locale: string | undefined;
  meta: RuntimeStreamResult["meta"];
  navigation: RuntimeStreamResult["navigation"];
  page: RenderedPage;
  title: string;
}> {
  const iterator = result.body[Symbol.asyncIterator]();
  let bodyHtml = "",
    islands: IslandInstance[] = [];
  for (;;) {
    const step = await iterator.next();
    if (step.done === true) {
      if (Array.isArray(step.value)) {
        islands = step.value;
      }
      break;
    }
    bodyHtml += step.value;
  }
  return {
    alternates: result.alternates,
    locale: result.locale,
    meta: result.meta,
    navigation: result.navigation,
    page: { bodyHtml, islands },
    title: result.title,
  };
}

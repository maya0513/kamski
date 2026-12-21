import { Fragment, createContext, h, type ComponentChildren, type VNode } from "preact";
import { useContext } from "preact/hooks";
import { renderToString } from "preact-render-to-string";
import {
  IslandContext,
  createIslandCollector,
  type IslandCollector,
  type IslandInfo,
  type IslandInstance,
} from "./island.ts";
import { EMPTY_IMAGE_MANIFEST, ImageContext, type ImageManifest } from "./image.ts";
import { escapeAttr, type RenderedPage } from "./render.ts";
import type { RuntimeStreamResult } from "../routing/runtime-result.ts";

const MAX_GENERATION = 100;

export type AsyncErrorFallback = ComponentChildren | ((error: unknown) => ComponentChildren);

export type AsyncBoundaryTask = () => Promise<ComponentChildren>;

export interface AsyncBoundaryProps {
  fallback?: ComponentChildren;
  errorFallback?: AsyncErrorFallback;
  children: AsyncBoundaryTask;
}

type BoundaryOutcome =
  | { kind: "resolved"; content: ComponentChildren }
  | { kind: "error"; error: unknown };

interface BoundaryRecord {
  id: number;
  generation: number;
  errorFallback: AsyncErrorFallback | undefined;
  outcome: Promise<BoundaryOutcome>;
}

interface AsyncCollector {
  records: BoundaryRecord[];
  generation: number;
  register(
    task: () => Promise<ComponentChildren>,
    errorFallback: AsyncErrorFallback | undefined,
  ): BoundaryRecord;
}

async function runBoundaryTask(task: () => Promise<ComponentChildren>): Promise<BoundaryOutcome> {
  try {
    return { content: await task(), kind: "resolved" };
  } catch (error) {
    return { error, kind: "error" };
  }
}

function createAsyncCollector(): AsyncCollector {
  const records: BoundaryRecord[] = [];
  const collector: AsyncCollector = {
    generation: 0,
    records,
    register(task, errorFallback) {
      const { generation } = collector,
        outcome: Promise<BoundaryOutcome> =
          generation > MAX_GENERATION
            ? Promise.resolve({
                error: new Error(`async boundary nesting exceeded ${MAX_GENERATION} levels`),
                kind: "error",
              })
            : runBoundaryTask(task),
        record: BoundaryRecord = { errorFallback, generation, id: records.length, outcome };
      records.push(record);
      return record;
    },
  };
  return collector;
}

const AsyncContext = createContext<AsyncCollector | null>(null);

export function AsyncBoundary(props: AsyncBoundaryProps): VNode {
  const collector = useContext(AsyncContext);
  if (typeof props.children !== "function") {
    throw new TypeError(
      "AsyncBoundary children must be a function returning a promise (the async task)",
    );
  }
  if (collector === null) {
    return h(Fragment, null, props.fallback);
  }
  const record = collector.register(props.children, props.errorFallback);
  return h(
    Fragment,
    null,
    h("span", { "data-kamski-async-start": String(record.id), hidden: true }),
    props.fallback,
    h("span", { "data-kamski-async-end": String(record.id), hidden: true }),
  );
}

export function asyncSwap(id: number): void {
  const src = document.querySelector(`#kamski-async-src-${id}`),
    start = document.querySelector(`[data-kamski-async-start="${id}"]`);
  if (src === null || start === null) {
    src?.remove();
    return;
  }
  const isEnd = (node: ChildNode | null): boolean =>
    node instanceof HTMLElement && node.dataset.kamskiAsyncEnd === String(id);
  let node: ChildNode | null = start.nextSibling;
  while (node !== null && !isEnd(node)) {
    const next: ChildNode | null = node.nextSibling;
    node.remove();
    node = next;
  }
  let anchor: ChildNode = start,
    child: ChildNode | null = src.firstChild;
  while (child !== null) {
    if (node === null) {
      anchor.after(child);
      anchor = child;
    } else {
      node.before(child);
    }
    child = src.firstChild;
  }
  start.remove();
  node?.remove();
  src.remove();
}

const ASYNC_SWAP_SOURCE = asyncSwap.toString();

export const ASYNC_SWAP_SCRIPT = `<script>globalThis.__kamskiAsync=${ASYNC_SWAP_SOURCE};</script>`;

function nonceAttribute(nonce: string | undefined): string {
  return nonce === undefined ? "" : ` nonce="${escapeAttr(nonce)}"`;
}

function asyncSwapScript(nonce: string | undefined): string {
  return nonce === undefined
    ? ASYNC_SWAP_SCRIPT
    : `<script${nonceAttribute(nonce)}>globalThis.__kamskiAsync=${ASYNC_SWAP_SOURCE};</script>`;
}

export interface StreamRenderOptions {
  islandInfo?: ReadonlyMap<object, IslandInfo>;
  imageManifest?: ImageManifest;
  scriptNonce?: string;
}

interface RenderSession {
  islands: IslandCollector;
  async: AsyncCollector;
  images: ImageManifest;
  nonce: string | undefined;
}

function createSession(options?: StreamRenderOptions): RenderSession {
  const info = options?.islandInfo;
  return {
    async: createAsyncCollector(),
    images: options?.imageManifest ?? EMPTY_IMAGE_MANIFEST,
    islands: createIslandCollector((definition) => info?.get(definition)),
    nonce: options?.scriptNonce,
  };
}

function renderOnce<P>(node: VNode<P>, session: RenderSession): string {
  const wrapped = h(
    IslandContext.Provider,
    { value: session.islands },
    h(
      AsyncContext.Provider,
      { value: session.async },
      h(ImageContext.Provider, { value: session.images }, node),
    ),
  );
  return renderToString(wrapped);
}

function isErrorFallbackFn(
  value: AsyncErrorFallback,
): value is (error: unknown) => ComponentChildren {
  return typeof value === "function";
}

function renderBoundaryContent(
  record: BoundaryRecord,
  outcome: BoundaryOutcome,
  session: RenderSession,
): string {
  const previous = session.async.generation;
  session.async.generation = record.generation + 1;
  try {
    if (outcome.kind === "error") {
      const { errorFallback } = record;
      if (isErrorFallbackFn(errorFallback)) {
        return renderOnce(h(Fragment, null, errorFallback(outcome.error)), session);
      }
      if (errorFallback !== undefined) {
        return renderOnce(h(Fragment, null, errorFallback), session);
      }
      return renderOnce(
        h("div", { "data-kamski-async-error": String(record.id) }, "internal error"),
        session,
      );
    }
    return renderOnce(h(Fragment, null, outcome.content), session);
  } finally {
    session.async.generation = previous;
  }
}

function substituteBoundary(html: string, record: BoundaryRecord, contentHtml: string): string {
  const startAttr = `data-kamski-async-start="${record.id}"`,
    startAttrIndex = html.indexOf(startAttr);
  if (startAttrIndex === -1) {
    return html;
  }
  const endAttrIndex = html.indexOf(`data-kamski-async-end="${record.id}"`, startAttrIndex),
    spanStart = html.lastIndexOf("<", startAttrIndex),
    spanEnd = html.indexOf(">", endAttrIndex) + 1;
  return html.slice(0, spanStart) + contentHtml + html.slice(spanEnd);
}

async function resolveRemaining(
  html: string,
  session: RenderSession,
  outcomes: Map<number, BoundaryOutcome>,
): Promise<string> {
  const pending = session.async.records.filter((record) => !outcomes.has(record.id));
  if (pending.length === 0) {
    return html;
  }
  const settled = await Promise.all(
    pending.map(async (record) => ({ outcome: await record.outcome, record })),
  );
  let next = html;
  for (const { outcome, record } of settled) {
    outcomes.set(record.id, outcome);
  }
  for (const { outcome, record } of settled) {
    next = substituteBoundary(next, record, renderBoundaryContent(record, outcome, session));
  }
  return resolveRemaining(next, session, outcomes);
}

export async function renderPageResolved<P>(
  node: VNode<P>,
  options?: StreamRenderOptions,
): Promise<RenderedPage> {
  const session = createSession(options),
    shell = renderOnce(node, session),
    html =
      session.async.records.length === 0
        ? shell
        : await resolveRemaining(shell, session, new Map());
  return { bodyHtml: html, islands: session.islands.instances };
}

function patchChunk(id: number, contentHtml: string, nonce: string | undefined): string {
  return `<div hidden id="kamski-async-src-${id}">${contentHtml}</div><script${nonceAttribute(nonce)}>globalThis.__kamskiAsync(${id})</script>`;
}

interface SettledBoundary {
  record: BoundaryRecord;
  outcome: BoundaryOutcome;
}

async function* streamRemaining(session: RenderSession): AsyncGenerator<string, void, undefined> {
  const settled: SettledBoundary[] = [];
  let notify: (() => void) | null = null,
    attached = 0,
    done = 0,
    drained = 0;
  for (;;) {
    if (done >= session.async.records.length) {
      return;
    }
    while (attached < session.async.records.length) {
      const record = session.async.records[attached] as BoundaryRecord;
      attached += 1;
      void record.outcome.then((outcome) => {
        settled.push({ outcome, record });
        notify?.();
      });
    }
    if (drained >= settled.length) {
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
      notify = null;
    }
    const patches: string[] = [];
    while (drained < settled.length) {
      const next = settled[drained] as SettledBoundary;
      drained += 1;
      done += 1;
      patches.push(
        patchChunk(
          next.record.id,
          renderBoundaryContent(next.record, next.outcome, session),
          session.nonce,
        ),
      );
    }
    yield patches.join("");
  }
}

export async function* renderPageStream<P>(
  node: VNode<P>,
  options?: StreamRenderOptions,
): AsyncGenerator<string, IslandInstance[], undefined> {
  const session = createSession(options),
    html = renderOnce(node, session);
  yield session.async.records.length > 0 ? asyncSwapScript(session.nonce) + html : html;
  yield* streamRemaining(session);
  return session.islands.instances;
}

async function drainChunks(
  body: AsyncGenerator<string, IslandInstance[], undefined>,
  chunks: string[],
): Promise<IslandInstance[]> {
  const step = await body.next();
  if (step.done === true) {
    return step.value;
  }
  chunks.push(step.value);
  return drainChunks(body, chunks);
}

export async function collectStreamResult(result: RuntimeStreamResult): Promise<{
  title: string;
  meta: RuntimeStreamResult["meta"];
  page: RenderedPage;
}> {
  const chunks: string[] = [],
    islands = await drainChunks(result.body, chunks);
  return {
    meta: result.meta,
    page: { bodyHtml: chunks.join(""), islands },
    title: result.title,
  };
}

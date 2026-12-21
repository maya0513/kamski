import type { ComponentChildren, VNode } from "preact";
import { describe, expect, it } from "vite-plus/test";
import {
  AsyncBoundary,
  collectStreamResult,
  renderPageResolved,
  renderPageStream,
  type AsyncBoundaryTask,
} from "./render/stream.ts";
import type { RuntimeStreamResult } from "./routing/runtime.ts";
import { collectChunks, failingTask, taskOf } from "./stream.test-helpers.ts";

function NestedBoundary({ depth }: { depth: number }): VNode {
  return (
    <AsyncBoundary
      errorFallback={(error: unknown) => (
        <span>{error instanceof Error ? error.message : "unknown"}</span>
      )}
      fallback={<span>waiting</span>}
    >
      {async (): Promise<ComponentChildren> => {
        await Promise.resolve();
        return depth <= 0 ? <span>leaf</span> : <NestedBoundary depth={depth - 1} />;
      }}
    </AsyncBoundary>
  );
}

describe("AsyncBoundary nesting limit", () => {
  it("resolves nesting up to the generation limit", async () => {
    const page = await renderPageResolved(<NestedBoundary depth={100} />);
    expect(page.bodyHtml).toContain("leaf");
    expect(page.bodyHtml).not.toContain("exceeded");
  });

  it("fails nesting beyond the generation limit with the limit message", async () => {
    const page = await renderPageResolved(<NestedBoundary depth={101} />);
    expect(page.bodyHtml).toContain("async boundary nesting exceeded 100 levels");
    expect(page.bodyHtml).not.toContain("leaf");
  });

  it("keeps sibling subtrees at their own generation", async () => {
    const parents = Array.from({ length: 60 }, (_, i) => (
      <AsyncBoundary fallback={null}>
        {taskOf(<AsyncBoundary fallback={null}>{taskOf(<span>{`leaf${i}`}</span>)}</AsyncBoundary>)}
      </AsyncBoundary>
    ));
    const page = await renderPageResolved(<div>{parents}</div>);
    expect(page.bodyHtml).toContain("leaf0");
    expect(page.bodyHtml).toContain("leaf59");
    expect(page.bodyHtml).not.toContain("internal error");
    expect(page.bodyHtml).not.toContain("exceeded");
  });
});

describe("AsyncBoundary shell and error rendering", () => {
  it("rejects non-function children with the contract message", async () => {
    const bad = "not a task" as unknown as AsyncBoundaryTask;
    await expect(renderPageResolved(<AsyncBoundary>{bad}</AsyncBoundary>)).rejects.toThrow(
      "AsyncBoundary children must be a function returning a promise (the async task)",
    );
  });

  it("renders hidden placeholder spans around the fallback in the shell", async () => {
    const { chunks } = await collectChunks(
      renderPageStream(
        <div>
          <AsyncBoundary fallback={<p>waiting</p>}>{taskOf(<p>done</p>)}</AsyncBoundary>
        </div>,
      ),
    );
    expect(chunks[0]).toContain('<span data-kamski-async-start="0" hidden></span>');
    expect(chunks[0]).toContain('<span data-kamski-async-end="0" hidden></span>');
  });

  it("renders the internal error box for a rejected task without an error fallback", async () => {
    const page = await renderPageResolved(
      <AsyncBoundary fallback={<p>waiting</p>}>{failingTask(new Error("boom"))}</AsyncBoundary>,
    );
    expect(page.bodyHtml).toContain('<div data-kamski-async-error="0">internal error</div>');
  });

  it("substitutes the resolved content for the whole placeholder span", async () => {
    const page = await renderPageResolved(
      <div>
        <AsyncBoundary fallback={<p>waiting</p>}>{taskOf(<p>done</p>)}</AsyncBoundary>
      </div>,
    );
    expect(page.bodyHtml).toBe("<div><p>done</p></span></div>");
  });
});

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe("renderPageStream patch draining", () => {
  it("emits a patch for every settled boundary", async () => {
    const { chunks } = await collectChunks(
      renderPageStream(
        <div>
          <AsyncBoundary fallback={null}>{taskOf(<p>a</p>)}</AsyncBoundary>
          <AsyncBoundary fallback={null}>{taskOf(<p>b</p>)}</AsyncBoundary>
        </div>,
      ),
    );
    const joined = chunks.join("");
    expect(joined).toContain('id="kamski-async-src-0"');
    expect(joined).toContain('id="kamski-async-src-1"');
    expect(joined).toContain("<p>a</p>");
    expect(joined).toContain("<p>b</p>");
  });

  it("drains a boundary that settled while the consumer was paused", async () => {
    const gen = renderPageStream(
      <div>
        <AsyncBoundary fallback={<p>fast waiting</p>}>
          {async () => {
            await delay(1);
            return <p>fast done</p>;
          }}
        </AsyncBoundary>
        <AsyncBoundary fallback={<p>slow waiting</p>}>
          {async () => {
            await delay(20);
            return <p>slow done</p>;
          }}
        </AsyncBoundary>
      </div>,
    );
    const shell = await gen.next();
    expect(shell.value).toContain("fast waiting");
    const fast = await gen.next();
    expect(fast.value).toContain("fast done");
    await delay(40);
    const slow = await gen.next();
    expect(slow.value).toContain("slow done");
    const end = await gen.next();
    expect(end.done).toBe(true);
  });
});

async function* twoChunkBody(): AsyncGenerator<string, [], undefined> {
  await Promise.resolve();
  yield "a";
  yield "b";
  return [];
}

describe("collectStreamResult", () => {
  it("joins the stream chunks into the page body", async () => {
    const result: RuntimeStreamResult = { body: twoChunkBody(), meta: undefined, title: "T" };
    const collected = await collectStreamResult(result);
    expect(collected.page.bodyHtml).toBe("ab");
    expect(collected.title).toBe("T");
  });
});

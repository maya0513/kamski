// @vitest-environment happy-dom
import { h } from "preact";
import { describe, expect, it } from "vite-plus/test";
import { defineIsland } from "./render/island.ts";
import { documentParts, renderDocument, renderPage } from "./render/render.ts";
import type { RuntimeStreamResult } from "./routing/runtime.ts";
import {
  ASYNC_SWAP_SCRIPT,
  AsyncBoundary,
  collectStreamResult,
  renderPageResolved,
  renderPageStream,
} from "./render/stream.ts";
import { collectChunks, failingTask, taskOf } from "./stream.test-helpers.ts";

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function Note(props: { text: string }) {
  return <p>note: {props.text}</p>;
}
const NoteIsland = defineIsland(Note, { trigger: "load" });
const islandInfo = new Map([
  [NoteIsland.definition, { name: "Note", src: "/assets/islands/Note.js" }],
]);

function LoopBoundary() {
  return (
    <AsyncBoundary fallback={<p>waiting</p>}>
      {async () => {
        await delay(1);
        return <LoopBoundary />;
      }}
    </AsyncBoundary>
  );
}

describe("AsyncBoundary", () => {
  it("renders only the fallback without a server render context", () => {
    const page = renderPage(
      <div>
        <AsyncBoundary fallback={<p>waiting</p>}>{taskOf(<p>done</p>)}</AsyncBoundary>
      </div>,
    );
    expect(page.bodyHtml).toContain("waiting");
    expect(page.bodyHtml).not.toContain("done");
    expect(page.bodyHtml).not.toContain("data-kamski-async-start");
  });

  it("rejects non-function children", () => {
    expect(() =>
      renderPage(
        <AsyncBoundary fallback={<p>waiting</p>}>{(<p>static</p>) as never}</AsyncBoundary>,
      ),
    ).toThrow(TypeError);
  });
});

describe("renderPageResolved", () => {
  it("returns a boundary-free page as rendered", async () => {
    const page = await renderPageResolved(<p>plain</p>);
    expect(page.bodyHtml).toBe("<p>plain</p>");
    expect(page.islands).toEqual([]);
  });

  it("resolves a boundary inline and drops the fallback and markers", async () => {
    const page = await renderPageResolved(
      <div>
        <AsyncBoundary fallback={<p>waiting</p>}>{taskOf(<p>done</p>)}</AsyncBoundary>
      </div>,
    );
    expect(page.bodyHtml).toContain("<p>done</p>");
    expect(page.bodyHtml).not.toContain("waiting");
    expect(page.bodyHtml).not.toContain("data-kamski-async");
    expect(page.islands).toEqual([]);
  });

  it("resolves nested boundaries", async () => {
    const page = await renderPageResolved(
      <AsyncBoundary fallback={<p>outer waiting</p>}>
        {taskOf(
          <>
            <p>outer done</p>
            <AsyncBoundary fallback={<p>inner waiting</p>}>
              {taskOf(<p>inner done</p>)}
            </AsyncBoundary>
          </>,
        )}
      </AsyncBoundary>,
    );
    expect(page.bodyHtml).toContain("outer done");
    expect(page.bodyHtml).toContain("inner done");
    expect(page.bodyHtml).not.toContain("waiting");
  });

  it("discards a boundary that only existed inside a replaced fallback", async () => {
    const page = await renderPageResolved(
      <AsyncBoundary
        fallback={
          <AsyncBoundary fallback={<p>inner fallback</p>}>
            {taskOf(<p>inner content</p>)}
          </AsyncBoundary>
        }
      >
        {taskOf(<p>outer content</p>)}
      </AsyncBoundary>,
    );
    expect(page.bodyHtml).toContain("outer content");
    expect(page.bodyHtml).not.toContain("inner content");
    expect(page.bodyHtml).not.toContain("inner fallback");
  });

  it("renders the default error display for a failing task", async () => {
    const page = await renderPageResolved(
      <AsyncBoundary fallback={<p>waiting</p>}>{failingTask(new Error("boom"))}</AsyncBoundary>,
    );
    expect(page.bodyHtml).toContain('data-kamski-async-error="0"');
    expect(page.bodyHtml).toContain("internal error");
    expect(page.bodyHtml).not.toContain("boom");
  });

  it("renders a static custom error fallback", async () => {
    const page = await renderPageResolved(
      <AsyncBoundary errorFallback={<p>custom error</p>} fallback={<p>waiting</p>}>
        {failingTask(new Error("boom"))}
      </AsyncBoundary>,
    );
    expect(page.bodyHtml).toContain("custom error");
    expect(page.bodyHtml).not.toContain("boom");
  });

  it("passes the error to a function error fallback", async () => {
    const page = await renderPageResolved(
      <AsyncBoundary
        errorFallback={(error: unknown) => (
          <p>failed: {error instanceof Error ? error.message : "?"}</p>
        )}
        fallback={<p>waiting</p>}
      >
        {failingTask(new Error("boom"))}
      </AsyncBoundary>,
    );
    expect(page.bodyHtml).toContain("failed: boom");
  });

  it("shows the generic text for non-Error thrown values in the default display", async () => {
    const page = await renderPageResolved(
      <AsyncBoundary fallback={<p>waiting</p>}>{failingTask("plain failure")}</AsyncBoundary>,
    );
    expect(page.bodyHtml).toContain("internal error");
    expect(page.bodyHtml).not.toContain("plain failure");
  });

  it("collects islands rendered inside boundary content", async () => {
    const page = await renderPageResolved(
      <AsyncBoundary fallback={<p>waiting</p>}>
        {taskOf(<NoteIsland text="from boundary" />)}
      </AsyncBoundary>,
      { islandInfo },
    );
    expect(page.bodyHtml).toContain("note: from boundary");
    expect(page.islands).toHaveLength(1);
    expect(page.islands[0]?.name).toBe("Note");
  });

  it("stops self-nesting boundaries at the generation cap with an error display", async () => {
    const page = await renderPageResolved(
      <div>
        <LoopBoundary />
      </div>,
    );
    expect(page.bodyHtml).toContain("internal error");
    expect(page.bodyHtml).toContain("data-kamski-async-error");
  });
});

describe("renderPageStream", () => {
  it("yields a single chunk without the swap script when there are no boundaries", async () => {
    const { chunks, islands } = await collectChunks(renderPageStream(<p>plain</p>));
    expect(chunks).toEqual(["<p>plain</p>"]);
    expect(islands).toEqual([]);
  });

  it("streams the fallback first and patches in completion order", async () => {
    const gen = renderPageStream(
      <div>
        <AsyncBoundary fallback={<p>slow waiting</p>}>
          {async () => {
            await delay(40);
            return <p>slow done</p>;
          }}
        </AsyncBoundary>
        <AsyncBoundary fallback={<p>fast waiting</p>}>
          {async () => {
            await delay(1);
            return <p>fast done</p>;
          }}
        </AsyncBoundary>
      </div>,
    );
    const first = await gen.next();
    expect(first.done).toBe(false);
    expect(first.value).toContain(ASYNC_SWAP_SCRIPT);
    expect(first.value).toContain("slow waiting");
    expect(first.value).toContain("fast waiting");
    expect(first.value).not.toContain("slow done");
    const { chunks } = await collectChunks(gen);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain("fast done");
    expect(chunks[0]).toContain("__kamskiAsync(1)");
    expect(chunks[1]).toContain("slow done");
    expect(chunks[1]).toContain("__kamskiAsync(0)");
  });

  it("puts the script nonce on the swap script and every patch script", async () => {
    const gen = renderPageStream(
      <div>
        <AsyncBoundary fallback={<p>waiting</p>}>{taskOf(<p>done</p>)}</AsyncBoundary>
      </div>,
      { scriptNonce: "nonce-value" },
    );
    const first = await gen.next();
    expect(first.done).toBe(false);
    expect(first.value).toContain('<script nonce="nonce-value">globalThis.__kamskiAsync=function');
    expect(first.value).not.toContain(ASYNC_SWAP_SCRIPT);
    const { chunks } = await collectChunks(gen);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toContain('<script nonce="nonce-value">globalThis.__kamskiAsync(0)</script>');
  });

  it("escapes the script nonce as an attribute value", async () => {
    const { chunks } = await collectChunks(
      renderPageStream(
        <AsyncBoundary fallback={<p>waiting</p>}>{taskOf(<p>done</p>)}</AsyncBoundary>,
        { scriptNonce: 'a"b<c' },
      ),
    );
    expect(chunks[0]).toContain('<script nonce="a&quot;b&lt;c">globalThis.__kamskiAsync=');
    expect(chunks[1]).toContain(
      '<script nonce="a&quot;b&lt;c">globalThis.__kamskiAsync(0)</script>',
    );
  });

  it("emits the plain scripts when no script nonce is given", async () => {
    const { chunks } = await collectChunks(
      renderPageStream(
        <AsyncBoundary fallback={<p>waiting</p>}>{taskOf(<p>done</p>)}</AsyncBoundary>,
      ),
    );
    expect(chunks[0]).toContain(ASYNC_SWAP_SCRIPT);
    expect(chunks[1]).toContain("<script>globalThis.__kamskiAsync(0)</script>");
    expect(chunks.join("")).not.toContain("nonce=");
  });

  it("drains boundaries that settled together in declaration order", async () => {
    const { chunks } = await collectChunks(
      renderPageStream(
        <div>
          <AsyncBoundary fallback={<p>w0</p>}>{taskOf(<p>d0</p>)}</AsyncBoundary>
          <AsyncBoundary fallback={<p>w1</p>}>{taskOf(<p>d1</p>)}</AsyncBoundary>
        </div>,
      ),
    );
    const patches = chunks.slice(1),
      patch = patches.join("");
    expect(patches).toHaveLength(1);
    expect(patch).toContain("d0");
    expect(patch).toContain("d1");
    expect(patch.indexOf("d0")).toBeLessThan(patch.indexOf("d1"));
  });

  it("patches a failing boundary with the error display, not a page failure", async () => {
    const { chunks } = await collectChunks(
      renderPageStream(
        <AsyncBoundary fallback={<p>waiting</p>}>
          {failingTask(new Error("stream boom"))}
        </AsyncBoundary>,
      ),
    );
    expect(chunks).toHaveLength(2);
    expect(chunks[1]).toContain('data-kamski-async-error="0"');
    expect(chunks[1]).toContain("internal error");
  });

  it("streams nested boundaries after their parent patch", async () => {
    const { chunks } = await collectChunks(
      renderPageStream(
        <AsyncBoundary fallback={<p>outer waiting</p>}>
          {taskOf(
            <>
              <p>outer done</p>
              <AsyncBoundary fallback={<p>inner waiting</p>}>
                {taskOf(<p>inner done</p>)}
              </AsyncBoundary>
            </>,
          )}
        </AsyncBoundary>,
      ),
    );
    expect(chunks).toHaveLength(3);
    expect(chunks[1]).toContain("outer done");
    expect(chunks[1]).toContain("inner waiting");
    expect(chunks[2]).toContain("inner done");
    expect(chunks[2]).toContain("__kamskiAsync(1)");
  });

  it("returns islands from boundary content", async () => {
    const { islands } = await collectChunks(
      renderPageStream(
        <AsyncBoundary fallback={<p>waiting</p>}>
          {taskOf(<NoteIsland text="streamed" />)}
        </AsyncBoundary>,
        { islandInfo },
      ),
    );
    expect(islands).toHaveLength(1);
  });
});

describe("collectStreamResult", () => {
  it("concatenates chunks and returns the islands", async () => {
    const result: RuntimeStreamResult = {
      body: renderPageStream(
        <AsyncBoundary fallback={<p>waiting</p>}>{taskOf(<p>done</p>)}</AsyncBoundary>,
      ),
      meta: { description: "d" },
      title: "t",
    };
    const collected = await collectStreamResult(result);
    expect(collected.title).toBe("t");
    expect(collected.meta).toEqual({ description: "d" });
    expect(collected.page.bodyHtml).toContain("waiting");
    expect(collected.page.bodyHtml).toContain("done");
    expect(collected.page.islands).toEqual([]);
  });
});

describe("documentParts", () => {
  it("reassembles into renderDocument output", () => {
    const page = renderPage(<NoteIsland text="x" />, { islandInfo });
    const options = {
      lang: "ja",
      loaderSrc: "/assets/client.js",
      meta: { description: "desc" },
      navigationSrc: "/assets/client.js",
      page,
      title: "title",
    };
    const parts = documentParts(options);
    expect(parts.head + page.bodyHtml + parts.tail).toBe(renderDocument(options));
    expect(parts.head).toContain("<title>title</title>");
    expect(parts.tail).toContain("data-kamski-payload");
  });
});

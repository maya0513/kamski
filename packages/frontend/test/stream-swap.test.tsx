// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import {
  ASYNC_SWAP_SCRIPT,
  AsyncBoundary,
  asyncSwap,
  renderPageStream,
} from "../src/render/stream.ts";
import { taskOf, collectChunks } from "./stream-helpers.ts";

describe("asyncSwap and ASYNC_SWAP_SCRIPT", () => {
  it("serializes the swap function into the script", () => {
    expect(ASYNC_SWAP_SCRIPT).toContain("globalThis.__kamskiAsync=function asyncSwap");
    expect(ASYNC_SWAP_SCRIPT).toContain("kamski-async-src-");
  });

  it("replaces the fallback between the markers with the patched content", async () => {
    const { chunks } = await collectChunks(
      renderPageStream(
        <div>
          <AsyncBoundary fallback={<p>waiting</p>}>{taskOf(<p>done</p>)}</AsyncBoundary>
        </div>,
      ),
    );
    document.body.innerHTML = chunks[0] ?? "";
    document.body.insertAdjacentHTML(
      "beforeend",
      (chunks[1] ?? "").replace(/<script>.*?<\/script>/u, ""),
    );
    asyncSwap(0);
    expect(document.body.textContent).toContain("done");
    expect(document.body.textContent).not.toContain("waiting");
    expect(document.body.querySelector("[data-kamski-async-start]")).toBeNull();
    expect(document.querySelector("#kamski-async-src-0")).toBeNull();
  });

  it("ignores unknown ids and removes an orphan patch source", () => {
    document.body.innerHTML = `<div hidden id="kamski-async-src-9"><p>orphan</p></div>`;
    asyncSwap(42);
    expect(document.querySelector("#kamski-async-src-9")).not.toBeNull();
    asyncSwap(9);
    expect(document.querySelector("#kamski-async-src-9")).toBeNull();
  });

  it("does nothing when the patch source is missing", () => {
    document.body.innerHTML = `<span data-kamski-async-start="3" hidden></span><p>fb</p><span data-kamski-async-end="3" hidden></span>`;
    asyncSwap(3);
    expect(document.body.textContent).toContain("fb");
  });

  it("removes the patch source when the start marker is not in the document", () => {
    document.body.innerHTML = `<div hidden id="kamski-async-src-5"><p>real</p></div>`;
    const start = document.createElement("span");
    start.dataset.kamskiAsyncStart = "5";
    asyncSwap(5);
    expect(document.querySelector("#kamski-async-src-5")).toBeNull();
    expect(start.isConnected).toBe(false);
  });

  it("handles an empty fallback and an empty patch source", () => {
    document.body.innerHTML =
      `<span data-kamski-async-start="6" hidden></span><span data-kamski-async-end="6" hidden></span>` +
      `<div hidden id="kamski-async-src-6"></div>`;
    asyncSwap(6);
    expect(document.body.querySelector("[data-kamski-async-start]")).toBeNull();
    expect(document.querySelector("#kamski-async-src-6")).toBeNull();
  });

  it("keeps siblings after the end marker and removes both markers", () => {
    document.body.innerHTML =
      `<span data-kamski-async-start="7" hidden></span><p>waiting</p><span data-kamski-async-end="7" hidden></span><p>after</p>` +
      `<div hidden id="kamski-async-src-7"><p>done</p></div>`;
    asyncSwap(7);
    expect(document.body.textContent).toContain("done");
    expect(document.body.textContent).toContain("after");
    expect(document.body.textContent).not.toContain("waiting");
    expect(document.body.querySelector("[data-kamski-async-start]")).toBeNull();
    expect(document.body.querySelector("[data-kamski-async-end]")).toBeNull();
    expect(document.querySelector("#kamski-async-src-7")).toBeNull();
  });

  it("swaps content even when the end marker is missing", () => {
    document.body.innerHTML =
      `<div><span data-kamski-async-start="4" hidden></span>text<p>fb</p></div>` +
      `<div hidden id="kamski-async-src-4"><p>real</p></div>`;
    asyncSwap(4);
    const div = document.body.querySelector("div");
    expect(div?.textContent).toBe("real");
    expect(document.querySelector("#kamski-async-src-4")).toBeNull();
  });
});

import { describe, expect, it } from "vite-plus/test";
import { createDispatcher } from "../src/index.ts";
import { entryOf, echoEndpoint } from "./dispatch-helpers.ts";

const routes = [entryOf(echoEndpoint)];

function stagedRequest(chunks: (Uint8Array | Error)[], state: { cancelled: boolean }): Request {
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      state.cancelled = true;
    },
    start(controller) {
      let index = 0;
      const push = (): void => {
        if (state.cancelled) {
          return;
        }
        const chunk = chunks[index];
        index += 1;
        if (chunk === undefined) {
          controller.close();
          return;
        }
        if (chunk instanceof Error) {
          controller.error(chunk);
          return;
        }
        controller.enqueue(chunk);
        setTimeout(push, 5);
      };
      push();
    },
  });
  return new Request("http://localhost/echo", {
    body: stream,
    duplex: "half",
    headers: { "content-type": "application/json" },
    method: "POST",
  } as RequestInit);
}

describe("body limit draining", () => {
  it("drains a short remainder instead of cancelling the body stream", async () => {
    const state = { cancelled: false };
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 50 });
    const response = await dispatch(stagedRequest([new Uint8Array(60), new Uint8Array(10)], state));
    expect(response.status).toBe(413);
    expect(state.cancelled).toBe(false);
  });

  it("cancels the body stream when the remainder passes the drain bound", async () => {
    const state = { cancelled: false };
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 50 });
    const response = await dispatch(
      stagedRequest([new Uint8Array(60), new Uint8Array(100)], state),
    );
    expect(response.status).toBe(413);
    expect(state.cancelled).toBe(true);
  });

  it("still answers 413 when the remainder stream fails while draining", async () => {
    const state = { cancelled: false };
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 50 });
    const response = await dispatch(
      stagedRequest([new Uint8Array(60), new Error("client went away")], state),
    );
    expect(response.status).toBe(413);
  });
});

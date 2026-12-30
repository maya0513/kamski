import { describe, expect, it } from "vite-plus/test";
import { createMemoryEndpointIdempotencyStore, defineCacheTag } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import { createDispatcher, defineEndpoint } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

const booksTag = defineCacheTag("books");
const output = v.object({ slug: v.string() });

function keyed(key: string): Request {
  return new Request("http://localhost/orders", {
    headers: { "idempotency-key": key },
    method: "POST",
  });
}

describe("declared cache invalidation and idempotency", () => {
  it("invalidates once across idempotency replay and releases the claim on failure", async () => {
    let handlerCalls = 0;
    let invalidations = 0;
    let failInvalidation = false;
    const endpoint = defineEndpoint(
      {
        auth: "public",
        idempotency: {
          maxStoredResponseBytes: 1024,
          principal: () => "user-1",
          retainCompletedMs: 60_000,
          retainPendingMs: 60_000,
          store: createMemoryEndpointIdempotencyStore(),
        },
        invalidates: [booksTag],
        method: "POST",
        output,
        path: "/orders",
      },
      () => {
        handlerCalls += 1;
        return { slug: "dune" };
      },
    );
    const dispatch = createDispatcher(
      [entryOf(endpoint)],
      {},
      {
        invalidateCache: async () => {
          invalidations += 1;
          if (failInvalidation) {
            throw new Error("store down");
          }
        },
      },
    );
    expect((await dispatch(keyed("a"))).status).toBe(200);
    const replay = await dispatch(keyed("a"));
    expect(replay.status).toBe(200);
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(handlerCalls).toBe(1);
    expect(invalidations).toBe(1);
    failInvalidation = true;
    expect((await dispatch(keyed("b"))).status).toBe(500);
    failInvalidation = false;
    expect((await dispatch(keyed("b"))).status).toBe(200);
    expect(handlerCalls).toBe(3);
    expect(invalidations).toBe(3);
  });
  it("invalidates before the form transport answers its redirect", async () => {
    const seen: string[][] = [];
    const endpoint = defineEndpoint(
      {
        auth: "public",
        formResponse: { redirect: "/thanks" },
        input: { body: v.object({ text: v.string() }) },
        invalidates: [booksTag],
        method: "POST",
        output,
        path: "/guestbook",
        transport: ["fetch", "form"],
      },
      () => ({ slug: "dune" }),
    );
    const dispatch = createDispatcher(
      [entryOf(endpoint)],
      {},
      {
        invalidateCache: async (tags) => {
          seen.push([...tags]);
        },
      },
    );
    const response = await dispatch(
      new Request("http://localhost/guestbook", {
        body: "text=hi",
        headers: {
          accept: "text/html",
          "content-type": "application/x-www-form-urlencoded",
          "sec-fetch-dest": "document",
          "sec-fetch-mode": "navigate",
          "sec-fetch-site": "same-origin",
        },
        method: "POST",
      }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/thanks");
    expect(seen).toEqual([["books"]]);
  });
});

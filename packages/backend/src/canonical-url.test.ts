import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { createDispatcher, defineEndpoint, socket } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { dispatchSocket, dispatchSocketUpgrade } from "./endpoints/socket-dispatch.ts";
import { fakeTransport } from "./socket.test-helpers.ts";

describe("canonical endpoint URLs", () => {
  it("redirects slash variants to the declared spelling and keeps the query", async () => {
    let calls = 0;
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ text: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ text: v.string() }),
        path: "/api/echo",
      },
      (input) => {
        calls += 1;
        return { text: input.body.text };
      },
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const variants = await Promise.all(
      ["http://localhost/api/echo/?next=1", "http://localhost//api//echo?next=1"].map(async (url) =>
        dispatch(
          new Request(url, {
            body: JSON.stringify({ text: "hi" }),
            headers: { "content-type": "application/json" },
            method: "POST",
          }),
        ),
      ),
    );
    for (const response of variants) {
      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe("/api/echo?next=1");
    }
    expect(calls).toBe(0);
    const canonical = await dispatch(
      new Request("http://localhost/api/echo", {
        body: JSON.stringify({ text: "hi" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(canonical.status).toBe(200);
    expect(calls).toBe(1);
  });

  it("keeps param and rest captures and encoded slashes as written", async () => {
    const params = v.object({ slug: v.string() });
    const post = defineEndpoint(
      {
        auth: "public",
        input: { params },
        method: "GET",
        output: v.object({ slug: v.string() }),
        path: "/blog/[slug]",
      },
      (input) => ({ slug: input.params.slug }),
    );
    const pathArray = v.array(v.string());
    const restParams = v.object({ path: pathArray });
    const files = defineEndpoint(
      {
        auth: "public",
        input: { params: restParams },
        method: "GET",
        output: v.object({ path: pathArray }),
        path: "/files/[...path]",
      },
      (input) => ({ path: input.params.path }),
    );
    const dispatch = createDispatcher([entryOf(post), entryOf(files)], {});
    const encoded = await dispatch(new Request("http://localhost/blog/a%2Fb/"));
    expect(encoded.status).toBe(308);
    expect(encoded.headers.get("location")).toBe("/blog/a%2Fb");
    const served = await dispatch(new Request("http://localhost/blog/a%2Fb"));
    expect(await served.json()).toEqual({ slug: "a/b" });
    const rest = await dispatch(new Request("http://localhost/files/a//b/"));
    expect(rest.status).toBe(308);
    expect(rest.headers.get("location")).toBe("/files/a/b");
    const restServed = await dispatch(new Request("http://localhost/files/a/b"));
    expect(await restServed.json()).toEqual({ path: ["a", "b"] });
  });

  it("answers 404 for a variant without a corresponding route", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/about",
      },
      () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const unknowns = await Promise.all(
      ["http://localhost/nope/", "http://localhost//nope", "http://localhost//"].map(async (url) =>
        dispatch(new Request(url)),
      ),
    );
    for (const response of unknowns) {
      expect(response.status).toBe(404);
    }
    const root = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/",
      },
      () => ({ ok: true }),
    );
    const rootDispatch = createDispatcher([entryOf(root)], {});
    const rootVariant = await rootDispatch(new Request("http://localhost//?x=1"));
    expect(rootVariant.status).toBe(308);
    expect(rootVariant.headers.get("location")).toBe("/?x=1");
  });
});

describe("canonical socket URLs", () => {
  it("redirects a socket upgrade variant instead of accepting it", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive: v.null(), send: v.null() }),
        path: "/sock",
      },
      () => undefined,
    );
    const result = await dispatchSocket(
      [entryOf(endpoint)],
      new Request("http://localhost/sock/?x=1"),
      { ctx: null, transport: fakeTransport() as never },
    );
    expect(result && "response" in result && result.response.status).toBe(308);
    expect(result && "response" in result && result.response.headers.get("location")).toBe(
      "/sock?x=1",
    );
    const closes: [number, string][] = [];
    const server = {
      accept: (): void => undefined,
      addEventListener: (): void => undefined,
      close: (code: number, reason: string): void => {
        closes.push([code, reason]);
      },
      send: (): void => undefined,
    };
    function Pair(this: Record<string, unknown>): void {
      this["0"] = { ...server };
      this["1"] = server;
    }
    Reflect.set(globalThis, "WebSocketPair", Pair);
    try {
      const upgraded = await dispatchSocketUpgrade(
        [entryOf(endpoint)],
        new Request("http://localhost/sock/"),
        { ctx: null },
      );
      expect(upgraded?.status).toBe(308);
      expect(upgraded?.headers.get("location")).toBe("/sock");
      expect(closes).toEqual([[1008, "not found"]]);
    } finally {
      Reflect.deleteProperty(globalThis, "WebSocketPair");
    }
  });
});

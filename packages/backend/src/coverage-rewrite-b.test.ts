import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { csv, socket, withResponse } from "@kamski-js/core";
import { defineEndpoint, defineRequirement } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { handlerResultResponse } from "./endpoints/handler-result.ts";
import { invokeWithIdempotency } from "./endpoints/idempotency.ts";
import { dispatchSocket, socketResponseFor } from "./endpoints/socket-dispatch.ts";
import { wireSocket, workersSocketPair } from "./socket.ts";

const schema = v.object({ ok: v.boolean() });
const tick = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 5));
};

function fakeTransport() {
  let onMessage: ((text: string) => void) | undefined;
  let onClose: (() => void) | undefined;
  const transport = {
    closes: [] as [number, string][],
    sent: [] as string[],
    close(code = 1000, reason = "") {
      transport.closes.push([code, reason]);
    },
    emitClose() {
      onClose?.();
    },
    emitMessage(text: string) {
      onMessage?.(text);
    },
    onClose(listener: () => void) {
      onClose = listener;
    },
    onMessage(listener: (text: string) => void) {
      onMessage = listener;
    },
    send(text: string) {
      transport.sent.push(text);
    },
  };
  return transport;
}

describe("coverage rewrite handler and idempotency", () => {
  it("covers csv direct response and forged headers", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: csv([{ name: "n", value: (row: { n: number }) => row.n }]),
        path: "/csv",
      },
      async () => [{ n: 1 }],
    );
    const direct = await handlerResultResponse(
      endpoint,
      new Response("n\n1\n", { headers: { "content-type": "text/csv" } }),
      { notifyInvalidEvent: () => {} },
    );
    expect(direct.status).toBe(500);
    const forged = { ...endpoint, output: schema, responseHeaders: undefined } as never;
    const wrapped = await handlerResultResponse(
      forged,
      withResponse({ ok: true }, { headers: { "x-a": "1" } }),
      { notifyInvalidEvent: () => {} },
    );
    expect(wrapped.status).toBe(500);
    const plain = await handlerResultResponse(
      { ...endpoint, output: v.null(), responseHeaders: undefined } as never,
      null,
      { notifyInvalidEvent: () => {} },
    );
    expect(await plain.text()).toBe("null");
  });

  it("covers idempotency duplicate claim and store errors", async () => {
    const store = {
      claim: async () => ({
        kind: "duplicate",
        record: { expiresAt: Date.now() + 1000, fingerprint: "other", id: "x", response: null },
      }),
      complete: async () => {},
      peek: async () => null,
      release: async () => {
        throw new Error("release failed");
      },
      scope: "process",
    };
    const endpoint = defineEndpoint(
      {
        auth: "public",
        idempotency: {
          maxStoredResponseBytes: 100,
          principal: () => "u",
          retainCompletedMs: 1000,
          retainPendingMs: 1000,
          store: store as never,
        },
        method: "POST",
        output: schema,
        path: "/idem",
      },
      async () => ({ ok: true }),
    );
    const request = new Request("http://x/idem", {
      headers: { "idempotency-key": "k" },
      method: "POST",
    });
    const duplicate = await invokeWithIdempotency({
      context: "POST /idem",
      ctx: null,
      declaredHeaderNames: [],
      endpoint,
      input: { headers: {}, params: {}, query: {} },
      invoke: async () => Response.json({ ok: true }),
      notifyStoreError: () => {},
      request,
      resolved: [],
    });
    expect(duplicate.status).toBe(422);
    const failingStore = {
      ...store,
      claim: async () => ({ kind: "claimed" }),
      complete: async () => {
        throw new Error("complete failed");
      },
    };
    const errors: unknown[] = [];
    const ep2 = {
      ...endpoint,
      idempotency: { ...endpoint.idempotency, store: failingStore },
    } as never;
    const bodyless = new Response(null, { status: 200 });
    Object.defineProperty(bodyless, "clone", {
      value: () => ({
        text: async () => {
          throw new Error("no body");
        },
      }),
    });
    const settled = await invokeWithIdempotency({
      context: "POST /idem",
      ctx: null,
      declaredHeaderNames: [],
      endpoint: ep2,
      input: { headers: {}, params: {}, query: {} },
      invoke: async () => bodyless,
      notifyStoreError: (e) => errors.push(e),
      request: new Request("http://x/idem", {
        headers: { "idempotency-key": "k2" },
        method: "POST",
      }),
      resolved: [],
    });
    expect(settled.status).toBe(200);
    expect(errors).toHaveLength(1);
    const releaseStore = { ...store, claim: async () => ({ kind: "claimed" }) };
    const ep3 = {
      ...endpoint,
      idempotency: { ...endpoint.idempotency, store: releaseStore },
    } as never;
    const released = await invokeWithIdempotency({
      context: "POST /idem",
      ctx: null,
      declaredHeaderNames: [],
      endpoint: ep3,
      input: { headers: {}, params: {}, query: {} },
      invoke: async () => new Response("x", { status: 500 }),
      notifyStoreError: (e) => errors.push(e),
      request: new Request("http://x/idem", {
        headers: { "idempotency-key": "k3" },
        method: "POST",
      }),
      resolved: [],
    });
    expect(released.status).toBe(500);
    expect(errors).toHaveLength(2);
  });
});

describe("coverage rewrite socket", () => {
  it("covers wireSocket failures", async () => {
    const receive = v.object({ n: v.number() });
    const send = v.null();
    const errors: unknown[] = [];
    const t1 = fakeTransport();
    wireSocket({
      handler: (sock) => {
        sock.onMessage(async () => {
          throw new Error("listener");
        });
      },
      onError: (e) => errors.push(e),
      receive,
      send,
      transport: t1,
    });
    t1.emitMessage("not json");
    expect(t1.closes).toEqual([[1003, "message must be JSON"]]);
    t1.emitMessage('{"n":1}');
    const t2 = fakeTransport();
    wireSocket({
      handler: (sock) => {
        sock.onMessage(() => {});
      },
      onError: (e) => errors.push(e),
      receive,
      send,
      transport: t2,
    });
    t2.emitMessage('{"n":"x"}');
    expect(t2.closes).toEqual([[1003, "message failed its declared schema"]]);
    const t3 = fakeTransport();
    wireSocket({
      handler: (sock) => {
        sock.onMessage(async () => {
          throw new Error("async listener");
        });
        sock.send(null);
      },
      onError: (e) => errors.push(e),
      receive,
      send,
      transport: t3,
    });
    expect(t3.sent).toEqual(["null"]);
    t3.emitMessage('{"n":1}');
    await tick();
    expect(t3.closes).toContainEqual([1011, "internal error"]);
    t3.emitMessage('{"n":1}');
    const t4 = fakeTransport();
    wireSocket({
      handler: () => {
        throw new Error("handler");
      },
      onError: (e) => errors.push(e),
      receive,
      send,
      transport: t4,
    });
    expect(t4.closes).toEqual([[1011, "internal error"]]);
    const t5 = fakeTransport();
    wireSocket({
      handler: async () => {
        throw new Error("promise");
      },
      onError: (e) => errors.push(e),
      receive,
      send,
      transport: t5,
    });
    await tick();
    expect(t5.closes).toEqual([[1011, "internal error"]]);
    const t6 = fakeTransport();
    wireSocket({
      handler: (sock) => {
        sock.close();
        sock.send(null);
      },
      onError: () => {},
      receive,
      send,
      transport: t6,
    });
    expect(t6.sent).toEqual([]);
    const original = Reflect.get(globalThis, "WebSocketPair");
    Reflect.set(
      globalThis,
      "WebSocketPair",
      class {
        constructor() {
          return null as never;
        }
      },
    );
    try {
      expect(workersSocketPair()).toBeNull();
    } finally {
      Reflect.set(globalThis, "WebSocketPair", original);
    }
  });

  it("covers dispatchSocket refusals and input", async () => {
    const messages = socket({ receive: v.object({ n: v.number() }), send: v.null() });
    const endpoint = defineEndpoint(
      {
        auth: {
          requires: [
            defineRequirement("boom", [], async () => {
              throw new Error("req");
            }),
          ],
        },
        input: { headers: v.object({ "x-need": v.string() }) },
        method: "GET",
        output: messages,
        path: "/sock",
      },
      () => undefined,
    );
    const result = await dispatchSocket([entryOf(endpoint)], new Request("http://x/sock"), {
      ctx: null,
      hooks: { onError: () => {} },
      transport: fakeTransport(),
    });
    expect(result && "response" in result && result.response.status).toBe(500);
    const ep2 = defineEndpoint(
      {
        auth: "public",
        input: { headers: v.object({ "x-need": v.string() }) },
        method: "GET",
        output: messages,
        path: "/sock2",
      },
      (_input, _ctx, _resolved, sock) => {
        sock.send(null);
        sock.close();
        sock.close();
      },
    );
    const t = fakeTransport();
    const accepted = await dispatchSocket(
      [entryOf(ep2)],
      new Request("http://x/sock2", { headers: { "x-need": "1" } }),
      { ctx: null, transport: t },
    );
    expect(accepted).toMatchObject({ accepted: true });
    expect(t.sent).toEqual(["null"]);
    const refused = await dispatchSocket([entryOf(ep2)], new Request("http://x/sock2"), {
      ctx: null,
      transport: fakeTransport(),
    });
    expect(refused && "response" in refused && refused.response.status).toBe(400);
    const immutable = { ...entryOf(ep2), auth: "required" };
    const req = new Request("http://x/sock2", { headers: { "x-need": "1" } });
    const { queueResponseSetCookie } = await import("@kamski-js/core/internal");
    queueResponseSetCookie(req, "a=1; Path=/");
    const stamped = await dispatchSocket([immutable as never], req, {
      ctx: null,
      transport: fakeTransport(),
    });
    expect(
      stamped && "response" in stamped && stamped.response.headers.get("x-content-type-options"),
    ).toBe("nosniff");
    const upgrade = await socketResponseFor(
      entryOf(ep2),
      new Request("http://x/sock2", { headers: { upgrade: "websocket", "x-need": "1" } }),
      { ctx: null, params: {} },
    );
    expect(upgrade?.status).toBe(426);
  });
});

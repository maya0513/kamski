import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineEndpoint, socket } from "./index.ts";

import {
  socketHandleFor,
  suppliedValid,
  validatedSocketInput,
} from "./endpoints/socket-dispatch-input.ts";

import type { SocketTransport } from "./socket.ts";

const receive = v.object({ n: v.number() });
const send = v.object({ n: v.number() });
const tick = async (): Promise<void> =>
  new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });

interface FakeTransport extends SocketTransport {
  closes: [number, string][];
  emitClose(): void;
  emitMessage(text: string): void;
  sent: string[];
}

function fakeTransport(): FakeTransport {
  let messageListener: ((text: string) => void) | undefined;
  let closeListener: (() => void) | undefined;
  const transport: FakeTransport = {
    closes: [],
    sent: [],
    close(code = 1000, reason = ""): void {
      transport.closes.push([code, reason]);
    },
    emitClose(): void {
      closeListener?.();
    },
    emitMessage(text: string): void {
      messageListener?.(text);
    },
    onClose(listener): void {
      closeListener = listener;
    },
    onMessage(listener): void {
      messageListener = listener;
    },
    send(text: string): void {
      transport.sent.push(text);
    },
  };
  return transport;
}

describe("socket input", () => {
  it("requires supplied headers", () => {
    const endpoint = { responseHeaders: { "x-a": { required: true } } };
    expect(suppliedValid(endpoint as never, {}, [])).toBe(false);
    expect(suppliedValid(endpoint as never, { "X-A": "1" }, [])).toBe(true);
    const optional = { responseHeaders: { "x-a": { required: false } } };
    expect(suppliedValid(optional as never, {}, [])).toBe(true);
    const mixed = {
      responseHeaders: { "x-a": { required: true }, "x-b": { required: false } },
    };
    expect(suppliedValid(mixed as never, { "x-b": "1" }, [])).toBe(false);
  });

  it("validates params and headers at their paths", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: {
          headers: v.object({ "x-a": v.string() }),
          params: v.object({ room: v.string() }),
        },
        method: "GET",
        output: socket({ receive, send }),
        path: "/sock/[room]",
      },
      () => undefined,
    );
    expect(
      validatedSocketInput(
        endpoint,
        { room: "a" },
        new Request("http://x/sock/a", {
          headers: { "x-a": "1" },
        }),
      ),
    ).toEqual({ value: { headers: { "x-a": "1" }, params: { room: "a" }, query: {} } });
    const badParams = validatedSocketInput(
      endpoint,
      {},
      new Request("http://x/sock/a", {
        headers: { "x-a": "1" },
      }),
    );
    const paramsBody = (await (badParams as { response: Response }).response.json()) as {
      issues: { path: unknown[] }[];
    };
    expect(paramsBody.issues[0]?.path).toEqual(["params", "room"]);
    const badHeaders = validatedSocketInput(
      endpoint,
      { room: "a" },
      new Request("http://x/sock/a"),
    );
    const headersBody = (await (badHeaders as { response: Response }).response.json()) as {
      issues: { path: unknown[] }[];
    };
    expect(headersBody.issues[0]?.path).toEqual(["headers", "x-a"]);
    const bare = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive, send }),
        path: "/bare",
      },
      () => undefined,
    );
    expect(validatedSocketInput(bare, {}, new Request("http://x/bare"))).toEqual({
      value: { headers: {}, params: {}, query: {} },
    });
  });

  it("caps validation issues at one hundred", async () => {
    const issues = Array.from({ length: 101 }, (_, index) => ({
      code: "invalid",
      message: `issue ${index}`,
      params: {},
      path: ["params"],
    }));
    const endpoint = {
      access: { kind: "public" },
      input: { params: { runAt: () => ({ issues, ok: false }) } },
      method: "GET",
      output: socket({ receive, send }),
      path: "/sock",
      responseHeaders: {},
      status: 101,
    };
    const result = validatedSocketInput(endpoint as never, {}, new Request("http://x/sock"));
    const body = (await (result as { response: Response }).response.json()) as {
      issues: unknown[];
    };
    expect(body.issues).toHaveLength(100);
  });
});

describe("socket handle", () => {
  it("closes, registers, and fails through the handle", async () => {
    const transport = fakeTransport();
    const failures: unknown[] = [];
    let closed = false;
    let closeMarks = 0;
    const handle = socketHandleFor({
      fail: (error) => failures.push(error),
      isClosed: () => closed,
      output: socket({ receive, send }),
      setClosed: () => {
        closeMarks += 1;
        closed = true;
      },
      transport,
    });
    let closeSeen = 0;
    handle.onClose(() => {
      closeSeen += 1;
    });
    transport.emitClose();
    expect(closeSeen).toBe(1);
    handle.close(1000, "bye");
    expect(closeMarks).toBe(1);
    expect(transport.closes).toEqual([[1000, "bye"]]);
    handle.close(1001, "again");
    expect(closeMarks).toBe(1);
    expect(transport.closes).toEqual([[1000, "bye"]]);

    const second = fakeTransport();
    const secondFailures: unknown[] = [];
    let secondMarks = 0;
    const secondHandle = socketHandleFor({
      fail: (error) => secondFailures.push(error),
      isClosed: () => false,
      output: socket({ receive, send }),
      setClosed: () => {
        secondMarks += 1;
      },
      transport: second,
    });
    secondHandle.onMessage(() => {
      throw new Error("listener broke");
    });
    second.emitMessage("not json");
    expect(secondMarks).toBe(1);
    expect(second.closes).toEqual([[1003, "message must be JSON"]]);
    second.emitMessage(JSON.stringify({ n: "no" }));
    expect(secondMarks).toBe(2);
    expect(second.closes.at(-1)).toEqual([1003, "message failed its declared schema"]);
    second.emitMessage(JSON.stringify({ n: 1 }));
    expect(secondFailures.map((error) => (error as Error).message)).toEqual(["listener broke"]);
    secondHandle.send({ n: "no" });
    await tick();
    expect(secondFailures.map((error) => (error as Error).message)).toEqual([
      "listener broke",
      "socket send failed its declared schema",
    ]);
  });
});

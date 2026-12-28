import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, defineEndpoint, raw } from "./index.ts";
import { sendFetchResponse, toFetchRequest } from "@kamski-js/core/node";
import { entryOf } from "./dispatch.test-helpers.ts";

describe("security hardening coverage raw and node headers", () => {
  it("rejects raw responses without a content type", async () => {
    const ep = defineEndpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/no-type" },
      async () => new Response(null),
    );
    const dispatch = createDispatcher([entryOf(ep)], null);
    expect((await dispatch(new Request("http://localhost/no-type"))).status).toBe(500);
  });

  it("joins node array headers and strips hop-by-hop response headers", async () => {
    const request = await toFetchRequest({
      headers: { cookie: ["a=1", "b=2"], "x-list": ["one", "two"], "x-none": undefined },
      method: "GET",
      resume: () => {},
      url: "/x",
    } as never);
    expect(request.headers.get("cookie")).toBe("a=1; b=2");
    expect(request.headers.get("x-list")).toBe("one, two");
    const seen = new Map<string>();
    const res = {
      end: () => {},
      flushHeaders: () => {},
      on: () => {},
      once: () => {},
      removeListener: () => {},
      setHeader: (name: string, value: unknown) => {
        seen.set(name, value);
      },
      statusCode: 0,
      writableEnded: false,
      write: () => true,
      writeHead: (_status: number, headers: Record<string, unknown>) => {
        for (const [name, value] of Object.entries(headers)) {
          seen.set(name, value);
        }
      },
    };
    const response = new Response("ok", {
      headers: { connection: "close", "set-cookie": "a=1; Path=/", "x-ok": "yes" },
    });
    await sendFetchResponse({ method: "GET" }, res as never, response);
    expect(seen.has("connection")).toBe(false);
    expect(seen.get("x-ok")).toBe("yes");
    expect(seen.has("set-cookie")).toBe(true);
  });
});

import { describe, expect, it } from "vite-plus/test";
import { composePluginHooks, composePluginMiddleware } from "../src/plugin-contribution.ts";
import { defineMiddleware } from "../src/routing/middleware.ts";

describe("plugin composition order", () => {
  it("runs plugin hooks in declaration order before app hooks", () => {
    const order: string[] = [],
      hook = (label: string) => ({
        onError: () => order.push(`${label}:error`),
        onRequest: () => order.push(`${label}:request`),
        onResponse: () => order.push(`${label}:response`),
      }),
      composed = composePluginHooks([hook("first"), undefined, hook("second")], hook("app"));
    const snapshot = {
      headers: new Headers(),
      method: "GET",
      requestId: "id",
      url: "https://example.test/",
    };
    composed?.onRequest?.(snapshot, null);
    composed?.onResponse?.({ durationMs: 1, headers: new Headers(), status: 200 }, snapshot, null);
    composed?.onError?.(new Error("x"), snapshot, null);
    expect(order).toEqual([
      "first:request",
      "second:request",
      "app:request",
      "first:response",
      "second:response",
      "app:response",
      "first:error",
      "second:error",
      "app:error",
    ]);
    expect(composePluginHooks([], null)).toBeNull();
    expect(composePluginHooks([undefined, {}], null)).toBeNull();
    const only = hook("only");
    order.length = 0;
    composePluginHooks([only], null)?.onRequest?.(snapshot, null);
    composePluginHooks([], only)?.onRequest?.(snapshot, null);
    expect(order).toEqual(["only:request", "only:request"]);
  });

  it("wraps plugin middleware around app middleware in declaration order", async () => {
    const order: string[] = [],
      wrap = (label: string) =>
        defineMiddleware(async (_request, next) => {
          order.push(`${label}:in`);
          const response = await next();
          order.push(`${label}:out`);
          response.headers.set(`x-${label}`, "on");
          return response;
        }),
      composed = composePluginMiddleware([wrap("first"), undefined, wrap("second")], wrap("app"));
    const response = await composed?.(new Request("https://example.test/"), async () => {
      order.push("page");
      return new Response("ok");
    });
    expect(order).toEqual([
      "first:in",
      "second:in",
      "app:in",
      "page",
      "app:out",
      "second:out",
      "first:out",
    ]);
    expect(response?.headers.get("x-first")).toBe("on");
    expect(composePluginMiddleware([], null)).toBeNull();
    expect(composePluginMiddleware([undefined], null)).toBeNull();
    const only = wrap("only");
    order.length = 0;
    await composePluginMiddleware([only], null)?.(
      new Request("https://example.test/"),
      async () => new Response("ok"),
    );
    await composePluginMiddleware([], only)?.(
      new Request("https://example.test/"),
      async () => new Response("ok"),
    );
    expect(order).toEqual(["only:in", "only:out", "only:in", "only:out"]);
  });

  it("keeps the memoized next and response check for every layer", async () => {
    let runs = 0;
    const twice = defineMiddleware(async (_request, next) => {
        await next();
        return next();
      }),
      composed = composePluginMiddleware([twice], twice);
    const response = await composed?.(new Request("https://example.test/"), async () => {
      runs += 1;
      return new Response("ok");
    });
    expect(runs).toBe(1);
    expect(await response?.text()).toBe("ok");
    const broken = composePluginMiddleware(
      [defineMiddleware(() => "no" as never)],
      defineMiddleware(async (_request, next) => next()),
    );
    await expect(
      broken?.(new Request("https://example.test/"), async () => new Response("ok")),
    ).rejects.toThrow("middleware must return a Response");
  });
});

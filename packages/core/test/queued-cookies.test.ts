import { describe, expect, it, vi } from "vite-plus/test";
import {
  applyQueuedSetCookies,
  queueResponseSetCookie,
  takeQueuedSetCookies,
  withMutatedHeaders,
} from "../src/queued-cookies.ts";

describe("queued response set cookies", () => {
  it("returns the cookies queued for a request once, in order", () => {
    const request = new Request("http://localhost/"),
      other = new Request("http://localhost/");
    expect(takeQueuedSetCookies(request)).toEqual([]);
    queueResponseSetCookie(request, "a=; Max-Age=0");
    queueResponseSetCookie(request, "b=; Max-Age=0");
    expect(takeQueuedSetCookies(other)).toEqual([]);
    expect(takeQueuedSetCookies(request)).toEqual(["a=; Max-Age=0", "b=; Max-Age=0"]);
    expect(takeQueuedSetCookies(request)).toEqual([]);
  });

  it("applies the queued cookies to a response once", () => {
    const request = new Request("http://localhost/");
    queueResponseSetCookie(request, "a=1; Path=/");
    const response = applyQueuedSetCookies(request, new Response("ok"));
    expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/"]);
    const again = applyQueuedSetCookies(request, new Response("ok"));
    expect(again.headers.getSetCookie()).toEqual([]);
  });

  it("shares one registry through a global symbol so bundled module copies queue into the same map", () => {
    const host = globalThis as Record<symbol, WeakMap<Request, string[]> | undefined>,
      registry = host[Symbol.for("kamski.queuedSetCookies")];
    expect(registry).toBeInstanceOf(WeakMap);
    const request = new Request("http://localhost/");
    queueResponseSetCookie(request, "a=1; Path=/");
    expect(registry?.get(request)).toEqual(["a=1; Path=/"]);
    registry?.set(request, ["b=2; Path=/"]);
    expect(takeQueuedSetCookies(request)).toEqual(["b=2; Path=/"]);
  });
  it("rebuilds the response when its headers refuse mutation", () => {
    const headers = new Headers();
    headers.append("set-cookie", "a=1; Path=/");
    headers.append("set-cookie", "b=2; Path=/");
    const response = new Response("ok", { headers, status: 201, statusText: "Created" });
    vi.spyOn(response.headers, "append").mockImplementationOnce(() => {
      throw new TypeError("immutable");
    });
    const mutated = withMutatedHeaders(response, (next) => {
      next.append("set-cookie", "c=3; Path=/");
    });
    expect(mutated.status).toBe(201);
    expect(mutated.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/", "c=3; Path=/"]);
    const plain = new Response("ok");
    vi.spyOn(plain.headers, "set").mockImplementationOnce(() => {
      throw new TypeError("immutable");
    });
    const rebuilt = withMutatedHeaders(plain, (next) => {
      next.set("x-a", "b");
    });
    expect(rebuilt.headers.get("x-a")).toBe("b");
    const direct = new Response("ok");
    expect(
      withMutatedHeaders(direct, (next) => {
        next.set("x-a", "b");
      }),
    ).toBe(direct);
  });

  it("creates the shared registry on first load when no module copy has made one", async () => {
    const host = globalThis as Record<symbol, WeakMap<Request, string[]> | undefined>,
      key = Symbol.for("kamski.queuedSetCookies"),
      previous = host[key];
    Reflect.deleteProperty(host, key);
    vi.resetModules();
    try {
      const fresh = await import("../src/queued-cookies.ts"),
        request = new Request("http://localhost/");
      expect(host[key]).toBeInstanceOf(WeakMap);
      fresh.queueResponseSetCookie(request, "a=1; Path=/");
      vi.resetModules();
      const secondCopy = await import("../src/queued-cookies.ts");
      secondCopy.queueResponseSetCookie(request, "b=2; Path=/");
      expect(fresh.takeQueuedSetCookies(request)).toEqual(["a=1; Path=/", "b=2; Path=/"]);
    } finally {
      host[key] = previous;
      vi.resetModules();
    }
  });
});

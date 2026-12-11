import { describe, expect, it, vi } from "vite-plus/test";
import {
  applyQueuedSetCookies,
  queueResponseSetCookie,
  takeQueuedSetCookies,
} from "../src/endpoints/queued-cookies.ts";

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
  it("creates the shared registry on first load when no module copy has made one", async () => {
    const host = globalThis as Record<symbol, WeakMap<Request, string[]> | undefined>,
      key = Symbol.for("kamski.queuedSetCookies"),
      previous = host[key];
    Reflect.deleteProperty(host, key);
    vi.resetModules();
    try {
      const fresh = await import("../src/endpoints/queued-cookies.ts"),
        request = new Request("http://localhost/");
      expect(host[key]).toBeInstanceOf(WeakMap);
      fresh.queueResponseSetCookie(request, "a=1; Path=/");
      vi.resetModules();
      const secondCopy = await import("../src/endpoints/queued-cookies.ts");
      secondCopy.queueResponseSetCookie(request, "b=2; Path=/");
      expect(fresh.takeQueuedSetCookies(request)).toEqual(["a=1; Path=/", "b=2; Path=/"]);
    } finally {
      host[key] = previous;
      vi.resetModules();
    }
  });
});

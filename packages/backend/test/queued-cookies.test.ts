import { describe, expect, it } from "vite-plus/test";
import {
  applyQueuedSetCookies,
  queueResponseSetCookie,
  queuedSetCookieRegistry,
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

  it("shares one registry per host so bundled module copies queue into the same map", () => {
    const host: Record<symbol, WeakMap<Request, string[]> | undefined> = {},
      first = queuedSetCookieRegistry(host),
      second = queuedSetCookieRegistry(host);
    expect(second).toBe(first);
    expect(queuedSetCookieRegistry({})).not.toBe(first);
    expect(Object.getOwnPropertySymbols(host)).toEqual([Symbol.for("kamski.queuedSetCookies")]);
  });
});

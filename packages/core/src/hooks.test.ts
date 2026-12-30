import { describe, expect, it, vi } from "vite-plus/test";
import {
  hasHookCallbacks,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  responseSnapshot,
  snapshotOf,
  type DispatchHooks,
} from "./hooks.ts";

describe("requestSnapshot", () => {
  it("masks sensitive headers and keeps the rest", () => {
    const request = new Request("http://localhost/items?x=1", {
      headers: {
        authorization: "Bearer secret",
        cookie: "a=b",
        "x-api-key": "k",
        "x-csrf-token": "t",
        "x-plain": "visible",
      },
    });
    const snapshot = requestSnapshot(request);
    expect(snapshot.method).toBe("GET");
    expect(snapshot.url).toBe("http://localhost/items?x=1");
    expect(snapshot.headers.get("authorization")).toBe("[redacted]");
    expect(snapshot.headers.get("cookie")).toBe("[redacted]");
    expect(snapshot.headers.get("x-api-key")).toBe("[redacted]");
    expect(snapshot.headers.get("x-csrf-token")).toBe("[redacted]");
    expect(snapshot.headers.get("x-plain")).toBe("visible");
    expect(Object.isFrozen(snapshot)).toBe(true);
  });

  it("masks userinfo and sensitive query values", () => {
    const request = {
      headers: new Headers(),
      method: "GET",
      url: "http://user:pass@localhost/items?token=abc&x=1&api_key=def",
    } as Request;
    const snapshot = requestSnapshot(request);
    expect(snapshot.url).not.toContain("user");
    expect(snapshot.url).not.toContain("pass");
    expect(snapshot.url).not.toContain("abc");
    expect(snapshot.url).not.toContain("def");
    expect(snapshot.url).toContain("x=1");
    expect(snapshot.url).toContain("%5Bredacted%5D");
  });

  it("uses a parsed url when given and keeps plain urls untouched", () => {
    const request = new Request("http://localhost/items?session=abc");
    const snapshot = requestSnapshot(request, new URL(request.url));
    expect(snapshot.url).not.toContain("abc");
    const plain = new Request("http://localhost/items");
    expect(requestSnapshot(plain, new URL(plain.url)).url).toBe("http://localhost/items");
  });

  it("answers the raw url when it cannot be parsed", () => {
    const request = new Request("http://localhost/items");
    const fake = { headers: new Headers(), method: "GET", url: "not a url" } as Request;
    expect(requestSnapshot(fake).url).toBe("not a url");
    expect(requestSnapshot(request).url).toBe("http://localhost/items");
  });
});

describe("snapshotOf and responseSnapshot", () => {
  it("memoizes the snapshot on the state", () => {
    const request = new Request("http://localhost/items");
    const state = { request, snapshot: null, url: new URL(request.url) };
    const first = snapshotOf(state);
    expect(snapshotOf(state)).toBe(first);
  });

  it("masks set-cookie in response snapshots", () => {
    const response = new Response("ok", {
      headers: { "set-cookie": "a=b", "x-plain": "visible" },
      status: 201,
    });
    const snapshot = responseSnapshot(response);
    expect(snapshot.status).toBe(201);
    expect(snapshot.headers.get("set-cookie")).toBe("[redacted]");
    expect(snapshot.headers.get("x-plain")).toBe("visible");
  });
});

describe("notify functions", () => {
  const snapshot = requestSnapshot(new Request("http://localhost/items"));

  it("reports whether any callback is registered", () => {
    expect(hasHookCallbacks({})).toBe(false);
    expect(hasHookCallbacks({ onRequest: () => {} })).toBe(true);
    expect(hasHookCallbacks({ onResponse: () => {} })).toBe(true);
    expect(hasHookCallbacks({ onError: () => {} })).toBe(true);
    expect(hasHookCallbacks({ onAfterError: () => {} })).toBe(true);
  });

  it("calls each registered hook with its notice", () => {
    const onError = vi.fn(),
      onRequest = vi.fn(),
      onResponse = vi.fn();
    const hooks: DispatchHooks = { onError, onRequest, onResponse };
    const error = new Error("boom");
    notifyRequest(hooks, { ctx: "ctx", snapshot });
    notifyResponse(hooks, { ctx: "ctx", response: new Response("ok"), snapshot });
    notifyError(hooks, { ctx: "ctx", error, snapshot });
    expect(onRequest).toHaveBeenCalledWith(snapshot, "ctx");
    expect(onResponse).toHaveBeenCalledWith(
      expect.objectContaining({ status: 200 }),
      snapshot,
      "ctx",
    );
    expect(onError).toHaveBeenCalledWith(error, snapshot, "ctx");
  });

  it("does nothing without callbacks and swallows hook failures", () => {
    expect(() => {
      notifyRequest({}, { ctx: null, snapshot });
      notifyResponse({}, { ctx: null, response: new Response("ok"), snapshot });
      notifyError({}, { ctx: null, error: new Error("x"), snapshot });
    }).not.toThrow();
    const throwing: DispatchHooks = {
      onError: () => {
        throw new Error("hook failed");
      },
      onRequest: () => {
        throw new Error("hook failed");
      },
      onResponse: () => {
        throw new Error("hook failed");
      },
    };
    expect(() => {
      notifyRequest(throwing, { ctx: null, snapshot });
      notifyResponse(throwing, { ctx: null, response: new Response("ok"), snapshot });
      notifyError(throwing, { ctx: null, error: new Error("x"), snapshot });
    }).not.toThrow();
  });
});

describe("hook containment edges", () => {
  it("contains rejected promises from async hooks", async () => {
    const snapshot = requestSnapshot(new Request("http://localhost/items"));
    const declared = {
      onRequest: async (): Promise<void> => {
        throw new Error("async hook failed");
      },
    };
    const hooks = { ...declared };
    notifyRequest(hooks, { ctx: null, snapshot });
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 0);
    });
  });
});

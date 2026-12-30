import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  dispatchRequest,
  defineEndpoint,
  type DispatchHooks,
  type RequestSnapshot,
  type ResponseSnapshot,
  type RouteEntry,
} from "./index.ts";
import { v } from "@kamski-js/validation";
import { hasHookCallbacks, notifyError, notifyRequest, requestSnapshot } from "./internal.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

const healthEp = defineEndpoint(
  { auth: "public", method: "GET", output: v.object({ status: v.literal("ok") }), path: "/health" },
  async (): Promise<{ status: "ok" }> => ({ status: "ok" }),
);

const boomEp = defineEndpoint(
  { auth: "public", method: "GET", output: v.object({}), path: "/boom" },
  async (): Promise<Record<string, never>> => {
    throw new Error("handler boom");
  },
);

const routes: RouteEntry[] = [entryOf(healthEp), entryOf(boomEp)];

function first<T>(list: readonly T[]): T {
  const [item] = list;
  if (item === undefined) {
    throw new Error("expected at least one recorded entry");
  }
  return item;
}

interface Recorded {
  requests: RequestSnapshot[];
  responses: { response: ResponseSnapshot; request: RequestSnapshot }[];
  errors: { error: unknown; request: RequestSnapshot }[];
}

function recorder(): { hooks: DispatchHooks; recorded: Recorded } {
  const recorded: Recorded = { errors: [], requests: [], responses: [] };
  const hooks: DispatchHooks = {
    onError: (error, request) => {
      recorded.errors.push({ error, request });
    },
    onRequest: (request) => {
      recorded.requests.push(request);
    },
    onResponse: (response, request) => {
      recorded.responses.push({ request, response });
    },
  };
  return { hooks, recorded };
}

describe("dispatch hooks", () => {
  it("notifies request and response for a handled endpoint", async () => {
    const { hooks, recorded } = recorder();
    const response = await dispatchRequest(
      routes,
      new Request("http://localhost/health", { headers: { "x-trace": "t1" } }),
      { ctx: null, hooks },
    );
    expect(response?.status).toBe(200);
    expect(recorded.requests).toHaveLength(1);
    expect(first(recorded.requests).method).toBe("GET");
    expect(first(recorded.requests).url).toBe("http://localhost/health");
    expect(first(recorded.requests).headers.get("x-trace")).toBe("t1");
    expect(recorded.responses).toHaveLength(1);
    expect(first(recorded.responses).response.status).toBe(200);
    expect(first(recorded.responses).request).toBe(recorded.requests[0]);
    expect(recorded.errors).toHaveLength(0);
  });

  it("hands out frozen snapshots whose headers are copies", async () => {
    const { hooks, recorded } = recorder();
    const request = new Request("http://localhost/health", { headers: { "x-trace": "t1" } });
    await dispatchRequest(routes, request, { ctx: null, hooks });
    const snapshot = first(recorded.requests);
    expect(Object.isFrozen(snapshot)).toBe(true);
    snapshot.headers.set("x-trace", "forged");
    expect(request.headers.get("x-trace")).toBe("t1");
  });

  it("notifies onError and still answers 500 when the handler throws", async () => {
    const { hooks, recorded } = recorder();
    const response = await dispatchRequest(routes, new Request("http://localhost/boom"), {
      ctx: null,
      hooks,
    });
    expect(response?.status).toBe(500);
    expect(recorded.errors).toHaveLength(1);
    expect(first(recorded.errors).error).toBeInstanceOf(Error);
    expect((first(recorded.errors).error as Error).message).toBe("handler boom");
    expect(first(recorded.responses).response.status).toBe(500);
  });

  it("does not notify when no path matches (fallthrough stays silent)", async () => {
    const { hooks, recorded } = recorder();
    const response = await dispatchRequest(routes, new Request("http://localhost/nope"), {
      ctx: null,
      hooks,
    });
    expect(response).toBeNull();
    expect(recorded.requests).toHaveLength(0);
    expect(recorded.responses).toHaveLength(0);
  });

  it("notifies for the method-mismatch JSON 404", async () => {
    const { hooks, recorded } = recorder();
    const response = await dispatchRequest(
      routes,
      new Request("http://localhost/health", { method: "POST" }),
      { ctx: null, hooks },
    );
    expect(response?.status).toBe(404);
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(recorded.requests).toHaveLength(1);
    expect(first(recorded.responses).response.status).toBe(404);
  });

  it("notifies for the standalone dispatcher's own 404", async () => {
    const { hooks, recorded } = recorder();
    const handler = createDispatcher(routes, null, { hooks });
    const response = await handler(new Request("http://localhost/nope"));
    expect(response.status).toBe(404);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(recorded.requests).toHaveLength(1);
    expect(first(recorded.responses).response.status).toBe(404);
  });

  it("swallows hook exceptions so observation never breaks dispatch", async () => {
    const hooks: DispatchHooks = {
      onError: () => {
        throw new Error("hook boom");
      },
      onRequest: () => {
        throw new Error("hook boom");
      },
      onResponse: () => {
        throw new Error("hook boom");
      },
    };
    const ok = await dispatchRequest(routes, new Request("http://localhost/health"), {
      ctx: null,
      hooks,
    });
    expect(ok?.status).toBe(200);
    const failed = await dispatchRequest(routes, new Request("http://localhost/boom"), {
      ctx: null,
      hooks,
    });
    expect(failed?.status).toBe(500);
  });

  it("works when only some hooks are provided", async () => {
    const seen: number[] = [];
    const hooks: DispatchHooks = {
      onResponse: (response) => {
        seen.push(response.status);
      },
    };
    const response = await dispatchRequest(routes, new Request("http://localhost/health"), {
      ctx: null,
      hooks,
    });
    expect(response?.status).toBe(200);
    expect(seen).toEqual([200]);
    const empty = await dispatchRequest(routes, new Request("http://localhost/health"), {
      ctx: null,
      hooks: {},
    });
    expect(empty?.status).toBe(200);
  });
});

describe("dispatch hooks ctx", () => {
  it("passes one request-scoped view of the dispatch ctx to every callback", async () => {
    const ctx = { tag: "app-ctx" };
    const seen: unknown[] = [];
    const hooks: DispatchHooks = {
      onError: (_error, _request, innerCtx) => {
        seen.push(innerCtx);
      },
      onRequest: (_request, innerCtx) => {
        seen.push(innerCtx);
      },
      onResponse: (_response, _request, innerCtx) => {
        seen.push(innerCtx);
      },
    };
    const ok = await dispatchRequest(routes, new Request("http://localhost/health"), {
      ctx,
      hooks,
    });
    expect(ok?.status).toBe(200);
    const failed = await dispatchRequest(routes, new Request("http://localhost/boom"), {
      ctx,
      hooks,
    });
    expect(failed?.status).toBe(500);
    const mismatch = await dispatchRequest(
      routes,
      new Request("http://localhost/health", { method: "POST" }),
      { ctx, hooks },
    );
    expect(mismatch?.status).toBe(404);
    const handler = createDispatcher(routes, ctx, { hooks });
    const missing = await handler(new Request("http://localhost/nope"));
    expect(missing.status).toBe(404);
    expect(seen.length).toBeGreaterThan(0);
    expect(
      seen.every(
        (entry) =>
          typeof entry === "object" &&
          entry !== null &&
          (entry as { tag: string }).tag === "app-ctx",
      ),
    ).toBe(true);
    expect(new Set(seen).size).toBe(4);
  });
});

describe("dispatch hooks with a single callback", () => {
  it("notifies onRequest when it is the only hook provided", async () => {
    const seen: string[] = [];
    const hooks: DispatchHooks = {
      onRequest: (request) => {
        seen.push(request.url);
      },
    };
    const response = await dispatchRequest(routes, new Request("http://localhost/health"), {
      ctx: null,
      hooks,
    });
    expect(response?.status).toBe(200);
    expect(seen).toEqual(["http://localhost/health"]);
  });

  it("notifies onError when it is the only hook provided", async () => {
    const seen: unknown[] = [];
    const hooks: DispatchHooks = {
      onError: (error) => {
        seen.push(error);
      },
    };
    const response = await dispatchRequest(routes, new Request("http://localhost/boom"), {
      ctx: null,
      hooks,
    });
    expect(response?.status).toBe(500);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(Error);
  });

  it("creates the snapshot for an onError-only hook when the handler throws", async () => {
    const seen: string[] = [];
    const hooks: DispatchHooks = {
      onError: (_error, request) => {
        seen.push(request.url);
      },
    };
    const response = await dispatchRequest(routes, new Request("http://localhost/boom?ok=1"), {
      ctx: null,
      hooks,
    });
    expect(response?.status).toBe(500);
    expect(seen).toEqual(["http://localhost/boom?ok=1"]);
  });

  it("hasHookCallbacks reports whether any callback is present", () => {
    expect(hasHookCallbacks({})).toBe(false);
    expect(hasHookCallbacks({ onRequest: () => undefined })).toBe(true);
    expect(hasHookCallbacks({ onResponse: () => undefined })).toBe(true);
    expect(hasHookCallbacks({ onError: () => undefined })).toBe(true);
    const snapshot = requestSnapshot(new Request("http://localhost/health?ok=1"));
    expect(snapshot.url).toBe("http://localhost/health?ok=1");
    const passwordOnly = requestSnapshot({
      headers: new Headers(),
      method: "GET",
      url: "http://:pass@localhost/path",
    } as Request);
    expect(passwordOnly.url).not.toContain("pass");
    expect(() => {
      notifyRequest({}, { ctx: null, snapshot });
    }).not.toThrow();
    expect(() => {
      notifyError({}, { ctx: null, error: new Error("x"), snapshot });
    }).not.toThrow();
  });
});

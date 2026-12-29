import { describe, expect, it, vi } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { createDispatcher, defineEndpoint, socket } from "./index.ts";
import { declarationState } from "./endpoints/declaration-state.ts";
import {
  assertRateLimitDecision,
  assertRateLimitDeclarations,
  isRateLimitStore,
  prepareRateLimit,
  rateLimitGate,
  settleRateLimits,
  type RuntimeRateLimit,
} from "./endpoints/rate-limit.ts";
import { entryOf, echoEndpoint } from "./dispatch.test-helpers.ts";

const ctx = "endpoint GET /x";
const store = {
  scope: "process",
  consume: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
  peek: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
  record: async (): Promise<void> => undefined,
  reset: async (): Promise<void> => undefined,
};

function declaration(overrides: Record<string, unknown>): RuntimeRateLimit {
  const declared = assertRateLimitDeclarations(
    [{ key: "ip", limit: 5, onMissingIp: "reject", store, windowSeconds: 60, ...overrides }],
    ctx,
  );
  if (declared?.[0] === undefined) {
    throw new Error("declaration must resolve");
  }
  return declared[0];
}

describe("rate limit declaration", () => {
  it("recognizes only complete stores", () => {
    expect(isRateLimitStore(store)).toBe(true);
    expect(isRateLimitStore(null)).toBe(false);
    expect(isRateLimitStore({ ...store, reset: undefined })).toBe(false);
    expect(isRateLimitStore({ ...store, scope: undefined })).toBe(false);
    expect(isRateLimitStore({ ...store, scope: "global" })).toBe(false);
  });

  it("names each invalid field", () => {
    expect(() => declaration({ limit: 0 })).toThrow(
      "declares rateLimits[0].limit 0: the limit is a positive integer",
    );
    expect(() => declaration({ windowSeconds: 0 })).toThrow(
      "declares rateLimits[0].windowSeconds 0: the window is a positive number of seconds",
    );
    expect(() => declaration({ key: "user" })).toThrow(
      'declares rateLimits[0].key outside "ip", "session", and a key function',
    );
    expect(() => declaration({ count: "errors" })).toThrow(
      'declares rateLimits[0].count outside "requests" and "failures"',
    );
    expect(() => declaration({ bogus: true })).toThrow(
      'declares rateLimits[0] with an unknown field "bogus": known fields are count, key, limit, onMissingIp, resetOnSuccess, store, windowSeconds',
    );
  });

  it("accepts a one millisecond window and failures with resetOnSuccess", () => {
    const declared = declaration({ count: "failures", resetOnSuccess: true, windowSeconds: 0.001 });
    expect(declared.windowMs).toBe(1);
    expect(declared.count).toBe("failures");
    expect(declared.sessionIndex).toBe(-1);
  });
});

describe("rate limit key preparation", () => {
  const input = { body: undefined, headers: {}, params: {}, query: {} };

  it("rejects an empty session id and hashes a real one", async () => {
    const rateLimit = {
      ...declaration({ key: "session", onMissingIp: undefined }),
      sessionIndex: 0,
    };
    await expect(
      prepareRateLimit({
        context: ctx,
        ctx: {},
        input,
        rateLimit,
        request: new Request("http://x/"),
        resolved: [{ id: "" }],
      }),
    ).rejects.toThrow('rateLimits key "session" resolved without a session id');
    const prepared = await prepareRateLimit({
      context: ctx,
      ctx: {},
      input,
      rateLimit,
      request: new Request("http://x/"),
      resolved: [{ id: "session-0" }],
    });
    expect(prepared.kind).toBe("ready");
    if (prepared.kind === "ready") {
      expect(
        prepared.key.endsWith("27ac7a3cd2914d4585149aa02fc0856a9ec85a5c48e9e191f106968c36a52c3e"),
      ).toBe(true);
    }
  });

  it("marks an ip key without a client ip for rejection, or shares one bucket", async () => {
    const rejected = await prepareRateLimit({
      context: ctx,
      ctx: {},
      input,
      rateLimit: declaration({}),
      request: new Request("http://x/"),
      resolved: [],
    });
    expect(rejected.kind).toBe("missing-ip");
    const shared = await prepareRateLimit({
      context: ctx,
      ctx: {},
      input,
      rateLimit: declaration({ onMissingIp: "shared" }),
      request: new Request("http://x/"),
      resolved: [],
    });
    expect(shared.kind).toBe("ready");
    if (shared.kind === "ready") {
      expect(shared.key.endsWith("shared")).toBe(true);
    }
  });

  it("awaits the key function and bounds its result", async () => {
    const rateLimit = declaration({
      key: async (): Promise<string> => "k".repeat(512),
      onMissingIp: undefined,
    });
    const prepared = await prepareRateLimit({
      context: ctx,
      ctx: {},
      input,
      rateLimit,
      request: new Request("http://x/"),
      resolved: [],
    });
    expect(prepared.kind).toBe("ready");
    if (prepared.kind === "ready") {
      expect(prepared.key.endsWith("k".repeat(512))).toBe(true);
    }
    const bad = declaration({ key: async (): Promise<unknown> => 42, onMissingIp: undefined });
    await expect(
      prepareRateLimit({
        context: ctx,
        ctx: {},
        input,
        rateLimit: bad,
        request: new Request("http://x/"),
        resolved: [],
      }),
    ).rejects.toThrow("rateLimits[0] key function returned a value outside a non-empty string");
  });

  it("rejects a store factory resolving to a non-store", async () => {
    const rateLimit = declaration({ key: () => "k", onMissingIp: undefined, store: () => ({}) });
    await expect(
      prepareRateLimit({
        context: ctx,
        ctx: {},
        input,
        rateLimit,
        request: new Request("http://x/"),
        resolved: [],
      }),
    ).rejects.toThrow(
      "rateLimits[0] store must resolve to a rate limit store with consume, peek, record, and reset methods",
    );
  });
});

describe("rate limit decision validation", () => {
  it("rejects each malformed decision field", () => {
    const valid = { allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 };
    expect(assertRateLimitDecision(valid, ctx)).toBe(valid);
    for (const bad of [
      null,
      { ...valid, allowed: "yes" },
      { ...valid, remaining: Number.NaN },
      { ...valid, retryAfterMs: Number.POSITIVE_INFINITY },
      { ...valid, resetAt: Number.NaN },
    ]) {
      expect(() => assertRateLimitDecision(bad as never, ctx)).toThrow(
        "rateLimits store must return a decision with boolean allowed, finite remaining and retryAfterMs",
      );
    }
  });
});

async function invoke(
  settleStore: typeof store,
  response: Response,
  successStatus = 200,
): Promise<Response> {
  const gate = await rateLimitGate({
    context: ctx,
    ctx: {},
    input: { body: undefined, headers: {}, params: {}, query: {} },
    now: Date.now(),
    rateLimits: [
      declaration({
        count: "failures",
        key: () => "k",
        onMissingIp: undefined,
        resetOnSuccess: true,
        store: settleStore,
      }),
    ],
    request: new Request("http://x/"),
    resolved: [],
  });
  if (gate.denial !== null) {
    return gate.denial;
  }
  await settleRateLimits({
    now: Date.now(),
    prepared: gate.prepared,
    response,
    successStatus,
  });
  return response;
}

describe("rate limit failure settling", () => {
  it("records declared failures and propagates record errors", async () => {
    const recorded: string[] = [];
    const recording = {
      ...store,
      record: async (key: string): Promise<void> => {
        recorded.push(key);
      },
    };
    const response = await invoke(
      recording as typeof store,
      Response.json({ error: "no" }, { headers: { "x-kamski-declared-error": "1" }, status: 418 }),
    );
    expect(response.status).toBe(418);
    expect(recorded).toHaveLength(1);
    const failing = {
      ...store,
      record: async (): Promise<void> => {
        throw new Error("record failed");
      },
    };
    await expect(
      invoke(
        failing,
        Response.json(
          { error: "no" },
          { headers: { "x-kamski-declared-error": "1" }, status: 418 },
        ),
      ),
    ).rejects.toThrow("record failed");
  });

  it("resets only on the success status and propagates reset errors", async () => {
    let resets = 0;
    const resetting = {
      ...store,
      reset: async (): Promise<void> => {
        resets += 1;
      },
    };
    await invoke(resetting, Response.json({ ok: true }, { status: 201 }), 200);
    expect(resets).toBe(0);
    await invoke(resetting, Response.json({ ok: true }, { status: 200 }), 200);
    expect(resets).toBe(1);
    const failing = {
      ...store,
      reset: async (): Promise<void> => {
        throw new Error("reset failed");
      },
    };
    await expect(invoke(failing, Response.json({ ok: true }))).rejects.toThrow("reset failed");
  });
});

function staged(
  chunks: (Uint8Array | Error)[],
  state: { cancelled: boolean },
  cancelDelay = 0,
): Request {
  let stopped = false;
  const stream = new ReadableStream<Uint8Array>({
    async cancel() {
      stopped = true;
      if (cancelDelay > 0) {
        await new Promise((resolvePromise) => {
          setTimeout(resolvePromise, cancelDelay);
        });
      }
      state.cancelled = true;
    },
    start(controller) {
      let index = 0;
      const push = (): void => {
        if (stopped || state.cancelled || controller.desiredSize === null) {
          return;
        }
        const chunk = chunks[index];
        index += 1;
        if (chunk === undefined) {
          controller.close();
          return;
        }
        if (chunk instanceof Error) {
          controller.error(chunk);
          return;
        }
        controller.enqueue(chunk);
        setTimeout(push, 5);
      };
      push();
    },
  });
  return new Request("http://localhost/echo", {
    body: stream,
    duplex: "half",
    headers: { "content-type": "application/json" },
    method: "POST",
  } as RequestInit);
}

describe("body drain edges", () => {
  it("drains a remainder exactly at the bound without cancelling", async () => {
    const state = { cancelled: false };
    const dispatch = createDispatcher([entryOf(echoEndpoint)], null, { maxBodyBytes: 50 });
    const response = await dispatch(staged([new Uint8Array(60), new Uint8Array(50)], state));
    expect(response.status).toBe(413);
    expect(state.cancelled).toBe(false);
  });

  it("waits for cancellation to finish", async () => {
    const state = { cancelled: false };
    const dispatch = createDispatcher([entryOf(echoEndpoint)], null, { maxBodyBytes: 50 });
    const response = await dispatch(staged([new Uint8Array(60), new Uint8Array(100)], state, 20));
    expect(response.status).toBe(413);
    expect(state.cancelled).toBe(true);
  });

  it("answers payload_too_large when the remainder fails", async () => {
    const state = { cancelled: false };
    const clear = vi.spyOn(globalThis, "clearTimeout");
    try {
      const dispatch = createDispatcher([entryOf(echoEndpoint)], null, { maxBodyBytes: 50 });
      const response = await dispatch(staged([new Uint8Array(60), new Error("gone")], state));
      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
      expect(clear).toHaveBeenCalled();
    } finally {
      clear.mockRestore();
    }
  });
});

const socketOutput = socket({
  receive: v.object({ n: v.number() }),
  send: v.object({ n: v.number() }),
});

describe("declaration state", () => {
  it("classifies socket outputs", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socketOutput,
        path: "/sock",
      },
      () => undefined,
    );
    expect(declarationState(endpoint).outputKind).toBe("socket");
  });
});

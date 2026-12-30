import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { noContent } from "@kamski-js/core";
import { createDispatcher, defineEndpoint } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { createSseEventValidationError, typedSseResponse } from "./sse.ts";
import { createTestClient } from "./testing.ts";
import { prepareRateLimit } from "./endpoints/rate-limit.ts";
import { createMemoryRateLimitStore } from "@kamski-js/stores";

const schema = v.object({ ok: v.boolean() });

describe("coverage rewrite misc", () => {
  it("covers sse, testing, rate limit and dispatch branches", async () => {
    expect(createSseEventValidationError(null, []).message).not.toContain(":");
    async function* failing() {
      yield { data: { ok: true }, event: "tick" };
      throw new Error("boom");
    }
    const response = typedSseResponse({ tick: schema }, failing(), {
      errorSchema: { runAt: () => ({ ok: true, value: undefined }) } as never,
    });
    expect(await response.text()).toContain("event: error");
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { body: schema },
        invalidates: [],
        method: "POST",
        output: schema,
        path: "/t",
      },
      async () => ({ ok: true }),
    );
    const client = createTestClient([endpoint], { ctx: null });
    client.setCookie("a=1; Max-Age=0");
    client.setCookie(";");
    client.setCookie("b=2; Path=/");
    expect(client.cookieValue("b")).toBe("2");
    const posted = await client.request("POST", "/t", {
      body: { ok: true },
      headers: { "content-type": "application/json" },
    });
    expect(posted.status).toBe(200);
    const prepared = await prepareRateLimit({
      context: "POST /t",
      ctx: null,
      input: { headers: {}, params: {}, query: {} } as never,
      rateLimit: {
        index: 0,
        key: "session",
        limit: 1,
        sessionIndex: 0,
        store: createMemoryRateLimitStore(),
        windowMs: 1000,
        windowSeconds: 1,
      } as never,
      request: new Request("http://x/t", { method: "POST" }),
      resolved: ["not-object"],
    }).catch((error: unknown) => error);
    expect(prepared).toBeInstanceOf(Error);
    const webhookEp = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ name: v.string() }) },
        invalidates: [],
        method: "POST",
        output: schema,
        path: "/hook",
        webhook: {
          contentType: "application/x-www-form-urlencoded",
          signatureHeader: "x-sig",
          verify: async () => true,
        },
      } as never,
      async () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(webhookEp)], null);
    const hooked = await dispatch(
      new Request("http://x/hook", {
        body: "name=mina",
        headers: { "content-type": "application/x-www-form-urlencoded", "x-sig": "s" },
        method: "POST",
      }),
    );
    expect(hooked.status).toBe(200);
    const noContentEp = defineEndpoint(
      { auth: "public", method: "DELETE", invalidates: [], output: noContent(), path: "/gone" },
      async () => undefined,
    );
    const gone = await createDispatcher(
      [entryOf(noContentEp)],
      null,
    )(new Request("http://x/gone", { method: "DELETE" }));
    expect(gone.status).toBe(204);
  });
});

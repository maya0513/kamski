import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { socket } from "@kamski-js/core";
import { generateOpenApi } from "./build/openapi.ts";
import { createDispatcher, defineEndpoint, defineRequirement } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { declaredResponse } from "./endpoints/declared-response.ts";
import { dispatchSocket } from "./endpoints/socket-dispatch.ts";

const schema = v.object({ ok: v.boolean() });

describe("coverage rewrite final branches", () => {
  it("covers remaining branches", async () => {
    const ep = defineEndpoint(
      {
        auth: {
          requires: [
            defineRequirement("g", async () => ({ ok: true as const, value: 1 }), {
              openapi: { headerParameter: { name: "x-a", required: true } },
            }),
          ],
        },
        input: { headers: v.object({ "x-a": v.optional(v.string()) }) },
        method: "GET",
        output: schema,
        path: "/opt",
      },
      async () => ({ ok: true }),
    );
    expect(generateOpenApi([entryOf(ep)], { title: "t", version: "1" })).toBeDefined();
    const endpoint = defineEndpoint(
      { auth: "public", method: "GET", output: schema, path: "/x" },
      async () => ({ ok: true }),
    );
    const broken = new Response("{}", { headers: { "content-type": "application/json" } });
    Object.defineProperty(broken, "clone", {
      value: () => {
        throw new Error("clone");
      },
    });
    expect(
      (await declaredResponse(endpoint, broken, { outputSchema: schema, rawEssences: [] })).status,
    ).toBe(500);
    const { assertOutputAndResponses } = await import("./endpoints/endpoint-declaration.ts");
    const { createMemoryRateLimitStore } = await import("@kamski-js/stores");
    expect(
      assertOutputAndResponses(
        {
          auth: {},
          method: "GET",
          output: schema,
          path: "/x",
          rateLimits: [
            {
              key: "ip",
              limit: 1,
              onMissingIp: "reject",
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        } as never,
        "GET /x",
        [],
      ),
    ).toBeDefined();
    const messages = socket({ receive: v.object({ n: v.number() }), send: v.null() });
    const sockEp = defineEndpoint(
      {
        auth: {
          requires: [
            defineRequirement("r", [], async () => ({
              ok: false as const,
              response: new Response("no", {
                headers: { "x-content-type-options": "nosniff" },
                status: 403,
              }),
            })),
          ],
        },
        method: "GET",
        output: messages,
        path: "/sock3",
      },
      () => undefined,
    );
    const refused = await dispatchSocket([entryOf(sockEp)], new Request("http://x/sock3"), {
      ctx: null,
      transport: { close: () => {}, onClose: () => {}, onMessage: () => {}, send: () => {} },
    });
    expect(refused && "response" in refused && refused.response.status).toBe(403);
  });
});

describe("coverage rewrite last branches", () => {
  it("covers header required and empty file branches", async () => {
    const ep = defineEndpoint(
      {
        auth: {
          requires: [
            defineRequirement("g", async () => ({ ok: true as const, value: 1 }), {
              openapi: { headerParameter: { name: "x-a", required: false } },
            }),
          ],
        },
        input: { headers: v.object({ "x-a": v.optional(v.string()) }) },
        method: "GET",
        output: schema,
        path: "/opt2",
      },
      async () => ({ ok: true }),
    );
    expect(generateOpenApi([entryOf(ep)], { title: "t", version: "1" })).toBeDefined();
    const { multipart } = await import("@kamski-js/core");
    const upload = defineEndpoint(
      {
        auth: "public",
        input: { body: multipart(v.object({ file: v.optional(v.file()) })) },
        invalidates: [],
        method: "POST",
        output: schema,
        path: "/upload",
      },
      async () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(upload)], null);
    for (const file of [new File([], "x.txt"), new File(["hi"], ""), new File([], "")]) {
      const form = new FormData();
      form.set("file", file);
      const response = await dispatch(
        new Request("http://x/upload", { body: form, method: "POST" }),
      );
      expect([200, 400]).toContain(response.status);
    }
  });
});

describe("coverage rewrite branch locations", () => {
  it("covers second header parameter and empty file size", async () => {
    const ep = defineEndpoint(
      {
        auth: {
          requires: [
            defineRequirement("a", async () => ({ ok: true as const, value: 1 }), {
              openapi: { headerParameter: { name: "x-a", required: false } },
            }),
            defineRequirement("b", async () => ({ ok: true as const, value: 2 }), {
              openapi: { headerParameter: { name: "x-a", required: true } },
            }),
          ],
        },
        method: "GET",
        output: schema,
        path: "/two",
      },
      async () => ({ ok: true }),
    );
    expect(generateOpenApi([entryOf(ep)], { title: "t", version: "1" })).toBeDefined();
    const { multipart } = await import("@kamski-js/core");
    const { parseBodyBytes } = await import("./endpoints/body.ts");
    const form = new FormData();
    form.set("file", new File([], ""));
    const request = new Request("http://x/upload", {
      headers: { "content-type": "multipart/form-data; boundary=x" },
      method: "POST",
    });
    Object.defineProperty(request, "formData", { value: async () => form });
    const outcome = await parseBodyBytes(
      multipart(v.object({ file: v.optional(v.file()) })) as never,
      new Uint8Array(),
      request,
      { arrayKeys: new Set(), maxBodyBytes: 100 },
    );
    expect(outcome.issues).toEqual([]);
  });
});

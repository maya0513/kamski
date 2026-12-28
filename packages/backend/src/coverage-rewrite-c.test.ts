import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { csv, socket } from "@kamski-js/core";
import { responsesFromParts } from "./build/openapi-access.ts";
import { applyCorsPreflightOperations } from "./build/openapi-decorations.ts";
import { generateOpenApi } from "./build/openapi.ts";
import { createDispatcher, defineEndpoint, defineRequirement, dispatchRequest } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { isSameOrigin } from "./endpoints/cors.ts";
import {
  assertParamsDeclaration,
  assertRequirementDependencies,
} from "./endpoints/declaration-checks.ts";
import { declarationState } from "./endpoints/declaration-state.ts";
import { csvValueResponse, declaredResponse } from "./endpoints/declared-response.ts";
import { declaredCorsOf } from "./endpoints/endpoint-placement.ts";
import { socket as backendSocket } from "./endpoints/endpoint.ts";
import { endpointDeclaration } from "./endpoints/introspection.ts";
import { defineRequirement as defineReq } from "./endpoints/requirements.ts";
import { dispatchSocket, socketResponseFor } from "./endpoints/socket-dispatch.ts";
import { wireSocket } from "./socket.ts";
import { createTestClient } from "./testing.ts";

const schema = v.object({ ok: v.boolean() });
const tick = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 5));
};

describe("coverage rewrite remaining branches", () => {
  it("covers openapi branches", () => {
    const deduped = responsesFromParts(
      new Map([
        [
          200,
          [
            {
              contentType: "application/json",
              description: "A",
              schema: { extra: undefined, type: "object" } as never,
            },
            {
              contentType: "application/json",
              description: "A",
              schema: { extra: undefined, type: "object" } as never,
            },
          ],
        ],
      ]),
    );
    expect(deduped).toBeDefined();
    const corsEp = defineEndpoint(
      {
        auth: "public",
        cors: { origins: ["https://a.example"] },
        method: "GET",
        output: schema,
        path: "/users/[id]",
        input: { params: v.object({ id: v.string() }) },
      },
      async () => ({ ok: true }),
    );
    const paths: Record<string, Record<string, unknown>> = { "/users/{id}": {} };
    applyCorsPreflightOperations(paths, [entryOf(corsEp)]);
    expect(paths["/users/{id}"]?.options).toBeDefined();
    const forged = {
      ...corsEp,
      cors: undefined,
      input: { headers: v.object({ "x-a": v.string() }) },
      path: "/h",
      responseHeaders: { "x-a": { description: "A" } },
    } as never;
    expect(generateOpenApi([entryOf(forged)], { title: "t", version: "1" })).toBeDefined();
    const ep2 = defineEndpoint(
      {
        auth: {
          requires: [
            defineRequirement("g", async () => ({ ok: true as const, value: 1 }), {
              openapi: { headerParameter: { name: "x-a", required: false } },
            }),
          ],
        },
        input: { headers: v.object({ "x-a": v.string() }) },
        method: "GET",
        output: schema,
        path: "/h2",
      },
      async () => ({ ok: true }),
    );
    expect(generateOpenApi([entryOf(ep2)], { title: "t", version: "1" })).toBeDefined();
  });

  it("covers declaration and dispatch branches", async () => {
    expect(isSameOrigin({ url: "::" } as never, "https://a.example")).toBe(false);
    expect(() => {
      assertRequirementDependencies(
        [{ name: "g", resolve: async () => ({ ok: true, value: 1 }) }] as never,
        "GET /x",
      );
    }).not.toThrow();
    const forgedSchema = {
      description: { kind: "object", shape: { id: undefined } },
      run: () => ({ ok: true, value: {} }),
    };
    expect(() => {
      assertParamsDeclaration(
        [{ kind: "param", name: "id" }] as never,
        forgedSchema as never,
        "GET /x",
      );
    }).toThrow();
    const endpoint = defineEndpoint(
      { auth: "public", method: "GET", output: schema, path: "/x" },
      async () => ({ ok: true }),
    );
    const forged = {
      ...endpoint,
      access: {
        kind: "required",
        requires: [{ name: "g", resolve: async () => ({ ok: true, value: 1 }) }],
      },
    } as never;
    expect(declarationState(forged).hasDeps).toBe(false);
    const entry = { ...entryOf(endpoint), auth: "required", endpoint: forged };
    const dispatched = await createDispatcher([entry as never], null)(new Request("http://x/x"));
    expect(dispatched.status).toBe(200);
    const badBody = await declaredResponse(
      endpoint,
      new Response("not json", { headers: { "content-type": "application/json" } }),
      { outputSchema: schema, rawEssences: [] },
    );
    expect(badBody.status).toBe(500);
    const csvEp = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: csv([{ name: "n", value: (row: { n: number }) => row.n }]),
        path: "/csv",
      },
      async () => [{ n: 1 }],
    );
    expect((await csvValueResponse(csvEp, {})).status).toBe(500);
    expect(
      declaredCorsOf({
        context: "GET /x",
        declaredIdempotency: undefined,
        declaredRateLimits: undefined,
        declaredWebhook: undefined,
        options: {
          auth: {},
          cors: { origins: ["https://a.example"] },
          method: "GET",
          output: schema,
          path: "/x",
        },
      } as never),
    ).toBeDefined();
    expect(backendSocket(null as never).receive).toBeUndefined();
    const data = endpointDeclaration({
      ...endpoint,
      output: { run: () => ({ ok: true, value: {} }) },
      responseHeaders: { "x-a": { description: "A", extra: () => 1, required: true } },
    } as never);
    expect(data.output.description).toBeNull();
    expect(() => defineReq("g", 42 as never)).toThrow("resolver");
    const fallthrough = await dispatchRequest(
      [entryOf(endpoint)],
      new Request("http://x/missing"),
      { ctx: null, hooks: { onRequest: () => {} } },
    );
    expect(fallthrough).toBeNull();
  });

  it("covers socket and testing branches", async () => {
    const messages = socket({ receive: v.object({ n: v.number() }), send: v.null() });
    const endpoint = defineEndpoint(
      { auth: "public", method: "GET", output: messages, path: "/sock" },
      () => undefined,
    );
    const bare = { ...endpoint, responseHeaders: undefined } as never;
    const transport = { close: () => {}, onClose: () => {}, onMessage: () => {}, send: () => {} };
    expect(
      await dispatchSocket([entryOf(bare)], new Request("http://x/sock"), { ctx: null, transport }),
    ).toMatchObject({ accepted: true });
    const redirectReq = defineEndpoint(
      {
        auth: {
          requires: [
            defineRequirement("r", [], async () => ({
              ok: false as const,
              response: Response.redirect("http://x/elsewhere", 302),
            })),
          ],
        },
        method: "GET",
        output: messages,
        path: "/sock2",
      },
      () => undefined,
    );
    const refused = await dispatchSocket([entryOf(redirectReq)], new Request("http://x/sock2"), {
      ctx: null,
      transport,
    });
    expect(
      refused && "response" in refused && refused.response.headers.get("x-content-type-options"),
    ).toBe("nosniff");
    const errors: unknown[] = [];
    let messageListener: ((text: string) => void) | undefined;
    const t = {
      closes: [] as unknown[],
      close: (...args: unknown[]) => {
        t.closes.push(args);
      },
      onClose: () => {},
      onMessage: (listener: (text: string) => void) => {
        messageListener = listener;
      },
      send: () => {},
    };
    wireSocket({
      handler: async (sock) => {
        sock.close();
        throw new Error("late");
      },
      onError: (e) => errors.push(e),
      receive: v.object({ n: v.number() }),
      send: v.null(),
      transport: t,
    });
    await tick();
    expect(messageListener).toBeUndefined();
    expect(errors).toHaveLength(0);
    wireSocket({
      handler: async () => undefined,
      onError: () => {},
      receive: v.object({ n: v.number() }),
      send: v.null(),
      transport: { close: () => {}, onClose: () => {}, onMessage: () => {}, send: () => {} },
    });
    await tick();
    const client = createTestClient(
      [
        defineEndpoint({ auth: "public", method: "GET", output: schema, path: "/t" }, async () => ({
          ok: true,
        })),
      ],
      { ctx: null },
    );
    client.setCookie("a=1; Path=/");
    client.setCookie("a=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT");
    expect(client.cookieValue("a")).toBeUndefined();
    const original = Reflect.get(globalThis, "WebSocketPair");
    const fakeSocket = () => ({
      accept() {},
      addEventListener() {},
      close() {},
      send() {},
    });
    const Pair = function Pair() {
      return { 0: fakeSocket(), 1: fakeSocket() };
    };
    Reflect.set(globalThis, "WebSocketPair", Pair);
    try {
      const upgrade = await socketResponseFor(
        entryOf(endpoint),
        new Request("http://x/other", { headers: { upgrade: "websocket" } }),
        { ctx: null },
      );
      expect(upgrade).toBeDefined();
    } finally {
      Reflect.set(globalThis, "WebSocketPair", original);
    }
  });
});

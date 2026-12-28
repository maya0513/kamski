import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { raw } from "@kamski-js/core";
import {
  accessDescription,
  declaredResponseParts,
  emptyAccess,
  headerParametersOf,
  responsesFromParts,
} from "./build/openapi-access.ts";
import { generateOpenApi } from "./build/openapi.ts";
import { formRecord, parseBodyBytes, readBodyBytes, readBodyValue } from "./endpoints/body.ts";
import { parseWebhookBytes } from "./endpoints/body-webhook.ts";
import { corsOriginAllowed, corsPreflightResponse, derivedAllowHeaders } from "./endpoints/cors.ts";
import { defineEndpoint } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { defineRequirement } from "./endpoints/requirements.ts";

const schema = v.object({ ok: v.boolean() });

describe("coverage rewrite openapi access", () => {
  it("covers raw and plain declared parts and access fields", () => {
    const parts = declaredResponseParts({
      context: "GET /x",
      responses: {
        400: schema,
        401: { headers: { "x-a": { required: true } }, schema },
        402: {
          description: "Raw",
          headers: { "x-b": { required: false } },
          schema: raw(["text/plain"]),
        },
        403: raw(["text/html"]),
      },
      subject: "error",
    });
    expect([...parts.keys()]).toEqual([400, 401, 402, 403]);
    expect(() =>
      declaredResponseParts({
        context: "GET /x",
        responses: { 404: null },
        subject: "error",
      }),
    ).toThrow();
    const req = {
      name: "guard",
      openapi: {
        description: "Guarded",
        headerParameter: { description: "Key", name: "x-key" },
        responses: { 409: schema },
        securityScheme: { name: "guard", scheme: { type: "apiKey" } },
      },
    };
    const req2 = {
      name: "guard2",
      openapi: { headerParameter: { name: "x-two", required: false } },
    };
    const access = accessDescription([req, req2] as never, "GET /x");
    expect(access.descriptions).toEqual(["Guarded"]);
    expect(access.securitySchemes).toHaveLength(1);
    expect(access.headerParameters).toEqual([
      { description: "Key", name: "x-key", required: true },
      { name: "x-two", required: false },
    ]);
    const empty = emptyAccess();
    empty.headerParameters.push(
      { description: "Desc", name: "x-new", required: true },
      { description: "Fill", name: "x-old", required: false },
    );
    const params = headerParametersOf(empty, [{ in: "header", name: "x-old", required: false }]);
    expect(params).toContainEqual(expect.objectContaining({ description: "Fill", name: "x-old" }));
    expect(params).toContainEqual(expect.objectContaining({ description: "Desc", name: "x-new" }));
    expect(responsesFromParts(new Map([[200, []]]))).toEqual({ 200: { description: "OK" } });
    const deduped = responsesFromParts(
      new Map([
        [
          200,
          [
            { contentType: "application/json", description: "A", schema: undefined },
            { contentType: "application/json", description: "A", schema: undefined },
          ],
        ],
      ]),
    );
    expect(deduped).toBeDefined();
  });

  it("covers openapi input and parts branches", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { query: v.string() as never },
        method: "GET",
        output: schema,
        path: "/q",
        responseHeaders: { "x-a": "A" },
      } as never,
      async () => ({ ok: true }),
    );
    expect(generateOpenApi([entryOf(endpoint)], { title: "t", version: "1" })).toBeDefined();
    const ep2 = defineEndpoint(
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
        path: "/h",
      },
      async () => ({ ok: true }),
    );
    expect(generateOpenApi([entryOf(ep2)], { title: "t", version: "1" })).toBeDefined();
  });
});

describe("coverage rewrite body and cors", () => {
  it("covers body fallbacks", async () => {
    const throwing = {
      arrayBuffer: async () => {
        throw new Error("x");
      },
      body: null,
      headers: new Headers(),
    } as never;
    await expect(readBodyBytes(throwing, 10)).resolves.toEqual({ bytes: new Uint8Array(0) });
    const bare = { body: null, headers: new Headers() } as never;
    await expect(readBodyBytes(bare, 10)).resolves.toEqual({ bytes: new Uint8Array(0) });
    const declared = { body: null, headers: new Headers({ "content-length": "99" }) } as never;
    expect((await readBodyBytes(declared, 10)) as { response: Response }).toBeDefined();
    const errorStream = new Request("http://x/", {
      body: new ReadableStream({
        pull(c) {
          c.error(new Error("boom"));
        },
      }),
      duplex: "half",
      headers: { "content-type": "application/json" },
      method: "POST",
    } as never);
    const failed = await readBodyBytes(errorStream, 100);
    expect("response" in failed && failed.response.status).toBe(413);
    expect(
      formRecord(
        [
          ["n", ""],
          ["s", "x"],
        ],
        new Set(),
        v.object({ n: v.optional(v.coerce.number()), s: v.string() }) as never,
      ),
    ).toEqual({ s: "x" });
    expect(formRecord([["a", "1"]], new Set(), v.string() as never)).toEqual({ a: "1" });
    await expect(
      parseBodyBytes(undefined, new Uint8Array(), new Request("http://x/"), {
        arrayKeys: new Set(),
        maxBodyBytes: 10,
      }),
    ).resolves.toMatchObject({ value: undefined });
    const emptyWrong = await parseBodyBytes(
      schema as never,
      new Uint8Array(),
      new Request("http://x/", { headers: { "content-type": "text/plain" }, method: "POST" }),
      { arrayKeys: new Set(), maxBodyBytes: 10 },
    );
    expect(emptyWrong.issues.length).toBeGreaterThan(0);
    const wrong = await parseBodyBytes(
      schema as never,
      new TextEncoder().encode("{}"),
      new Request("http://x/", { headers: { "content-type": "text/plain" }, method: "POST" }),
      { arrayKeys: new Set(), maxBodyBytes: 10 },
    );
    expect(wrong.response?.status).toBe(415);
    await expect(
      readBodyValue(undefined, new Request("http://x/"), {
        arrayKeys: new Set(),
        maxBodyBytes: 10,
      }),
    ).resolves.toMatchObject({ value: undefined });
  });

  it("covers webhook bytes branches", () => {
    const webhook = {
      contentType: "text/plain",
      signatureHeader: "x-sig",
      verify: async () => true,
    } as never;
    const req = new Request("http://x/", {
      headers: { "content-type": "text/plain" },
      method: "POST",
    });
    expect(
      parseWebhookBytes(v.string() as never, new TextEncoder().encode("hello world"), req, {
        arrayKeys: new Set(),
        maxBodyBytes: 3,
        webhook,
      }).response?.status,
    ).toBe(413);
    const formHook = {
      contentType: "application/x-www-form-urlencoded",
      signatureHeader: "x-sig",
      verify: async () => true,
    } as never;
    const formReq = new Request("http://x/", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
    });
    const formSchema = v.object({ tags: v.optional(v.array(v.string())) });
    expect(
      parseWebhookBytes(formSchema as never, new TextEncoder().encode("tags=a&tags=b"), formReq, {
        arrayKeys: new Set(),
        maxBodyBytes: 100,
        webhook: formHook,
      }).value,
    ).toEqual({ tags: ["a", "b"] });
    expect(
      parseWebhookBytes(v.string() as never, new TextEncoder().encode("a=1"), formReq, {
        arrayKeys: new Set(),
        maxBodyBytes: 100,
        webhook: formHook,
      }).issues.length,
    ).toBeGreaterThan(0);
  });

  it("covers cors helpers", () => {
    const endpoint = defineEndpoint(
      { auth: "public", method: "GET", output: schema, path: "/c" },
      async () => ({ ok: true }),
    );
    expect(corsOriginAllowed(endpoint, "https://a.example")).toBe(false);
    const forged = {
      ...endpoint,
      access: {
        kind: "required",
        requires: [
          {
            kamskiHeaderName: undefined,
            kamskiKind: "csrf",
            name: "csrf",
            openapi: { headerParameter: { name: "X-Key" } },
          },
        ],
      },
      idempotency: {},
      input: { body: schema, headers: v.object({ "x-key": v.string() }) },
    } as never;
    expect(derivedAllowHeaders(forged)).toEqual([
      "content-type",
      "x-key",
      "x-csrf-token",
      "idempotency-key",
    ]);
    const corsEp = defineEndpoint(
      {
        auth: "public",
        cors: { origins: ["https://a.example"] },
        method: "GET",
        output: schema,
        path: "/p",
      },
      async () => ({ ok: true }),
    );
    const preflight = new Request("http://x/p", {
      headers: {
        "access-control-request-headers": "content-type",
        "access-control-request-method": "GET",
        origin: "https://a.example",
      },
      method: "OPTIONS",
    });
    expect(corsPreflightResponse([entryOf(corsEp)], preflight).status).toBe(403);
  });
});

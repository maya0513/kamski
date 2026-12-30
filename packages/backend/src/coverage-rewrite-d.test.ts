import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  assertDeclaredResponses,
  assertParamsDeclaration,
  assertRequirementOpenApi,
} from "./endpoints/declaration-checks.ts";
import {
  declaredCsrfCookieName,
  declaredErrorInfo,
  declaredResponse,
  csvValueResponse,
} from "./endpoints/declared-response.ts";
import { defineEndpoint, createDispatcher } from "./index.ts";
import { declaredFileBytes } from "./endpoints/file-bytes.ts";
import { endpointDeclaration } from "./endpoints/introspection.ts";
import { assertRateLimitDeclarations } from "./endpoints/rate-limit-declaration.ts";
import { defineRequirement } from "./endpoints/requirements.ts";
import { paginateQuery } from "./pagination.ts";
import { compareRouteEntries, routeEntries } from "./routing/route-table.ts";
import { isEndpoint } from "./endpoints/endpoint.ts";
import { defineEndpointImpl } from "./endpoints/endpoint-impl.ts";

const schema = v.object({ ok: v.boolean() });

describe("coverage rewrite declarations", () => {
  it("covers declaration check throws", () => {
    expect(() => {
      assertParamsDeclaration(
        [{ kind: "param", name: "id" }] as never,
        v.object({}) as never,
        "GET /x",
      );
    }).toThrow();
    expect(() => assertDeclaredResponses([] as never, "errors", "GET /x")).toThrow(
      "outside an object",
    );
    expect(() =>
      assertDeclaredResponses({ 400: { bogus: 1, schema } } as never, "errors", "GET /x"),
    ).toThrow();
    expect(() =>
      assertDeclaredResponses({ 400: { schema: 42 } } as never, "errors", "GET /x"),
    ).toThrow();
    expect(
      assertDeclaredResponses({ 400: { schema } }, "errors", "GET /x")[400]?.description,
    ).toBeUndefined();
    const req = (openapi: unknown) => ({ name: "g", openapi }) as never;
    expect(() => {
      assertRequirementOpenApi(req(42), "GET /x");
    }).toThrow("outside an object");
    expect(() => {
      assertRequirementOpenApi(req({ bogus: 1 }), "GET /x");
    }).toThrow("unknown field");
    expect(() => {
      assertRequirementOpenApi(req({ headerParameter: 42 }), "GET /x");
    }).toThrow("outside an object");
    expect(() => {
      assertRequirementOpenApi(req({ headerParameter: { bogus: 1, name: "x-a" } }), "GET /x");
    }).toThrow("unknown field");
    expect(() => {
      assertRequirementOpenApi(
        req({ headerParameter: { name: "x-a", required: "yes" } }),
        "GET /x",
      );
    }).toThrow("not a boolean");
    expect(() => {
      assertRequirementOpenApi(req({ securityScheme: 42 }), "GET /x");
    }).toThrow("outside an object");
    expect(() => {
      assertRequirementOpenApi(
        req({ securityScheme: { bogus: 1, name: "g", scheme: { type: "apiKey" } } }),
        "GET /x",
      );
    }).toThrow("unknown field");
  });

  it("covers endpoint declaration throws", () => {
    const base = { auth: "public" as const, method: "GET" as const, output: schema, path: "/x" };
    expect(() =>
      defineEndpoint({ ...base, bogus: 1 } as never, async () => ({ ok: true })),
    ).toThrow("unknown field");
    expect(() =>
      defineEndpoint(
        {
          ...base,
          auth: {
            bogus: 1,
            requires: [defineRequirement("g", [], async () => ({ ok: true as const, value: 1 }))],
          },
        } as never,
        async () => ({ ok: true }),
      ),
    ).toThrow("unknown field");
    expect(() =>
      defineEndpoint({ ...base, input: 42 } as never, async () => ({ ok: true })),
    ).toThrow();
    expect(() =>
      defineEndpoint({ ...base, input: { bogus: schema } } as never, async () => ({ ok: true })),
    ).toThrow("unknown field");
    expect(() =>
      defineEndpoint({ ...base, input: { query: 42 } } as never, async () => ({ ok: true })),
    ).toThrow("outside a schema");
    expect(() =>
      defineEndpoint(
        {
          ...base,
          input: { body: { kamskiMultipart: true, schema: 42 } },
          method: "POST",
        } as never,
        async () => ({ ok: true }),
      ),
    ).toThrow("multipart body outside a schema");
    expect(() =>
      defineEndpoint({ ...base, input: { body: 42 }, method: "POST" } as never, async () => ({
        ok: true,
      })),
    ).toThrow("input.body outside a schema");
    expect(() => defineEndpoint({ ...base, path: "/trail/" }, async () => ({ ok: true }))).toThrow(
      "must not be empty",
    );
    expect(() => defineEndpointImpl(base as never, 42)).toThrow("handler function");
    expect(isEndpoint(null)).toBe(false);
    expect(declaredFileBytes(null)).toBeNull();
    expect(() => paginateQuery([1], { perPage: 0 })).toThrow("positive integer");
    expect(() =>
      assertRateLimitDeclarations(
        [
          {
            key: "ip",
            limit: 1,
            onMissingIp: "reject",
            store: {
              consume: async () => ({}),
              peek: async () => ({}),
              record: async () => ({}),
              reset: async () => {},
              scope: "memory",
            },
            windowSeconds: 0.0001,
          },
        ] as never,
        "GET /x",
      ),
    ).toThrow();
  });

  it("covers requirement throws and forged introspection", () => {
    expect(() => defineRequirement("", [], async () => ({ ok: true as const, value: 1 }))).toThrow(
      "non-empty",
    );
    expect(() => defineRequirement("g", [], 42 as never)).toThrow("resolver");
    expect(() =>
      defineRequirement("g", async () => ({ ok: true as const, value: 1 }), 42 as never),
    ).toThrow("options must be an object");
    expect(() =>
      defineRequirement("g", async () => ({ ok: true as const, value: 1 }), { bogus: 1 } as never),
    ).toThrow("unknown");
    expect(() =>
      defineRequirement("g", async () => ({ ok: true as const, value: 1 }), { deps: 42 } as never),
    ).toThrow("deps must be an array");
    const endpoint = defineEndpoint(
      { auth: "public", method: "GET", output: schema, path: "/i" },
      async () => ({ ok: true }),
    );
    const forged = {
      ...endpoint,
      access: { kind: "required", requires: [{ name: "g" }] },
      errors: undefined,
      rateLimits: [{ key: "ip", limit: 1, store: { scope: 42 }, windowSeconds: 60 }],
      responseHeaders: { "x-a": null, "x-b": { description: /re/u, required: true } },
    } as never;
    const data = endpointDeclaration(forged);
    expect(data.auth).toEqual({ kind: "required", requirements: [{ dependsOn: [], name: "g" }] });
    expect(data.rateLimits[0]?.store).toEqual({ kind: "store", scope: "unknown" });
    const bare = { ...endpoint, errors: undefined, responseHeaders: undefined } as never;
    expect(endpointDeclaration(bare).errors).toEqual([]);
    expect(declaredErrorInfo(bare).errorStatuses).toEqual([]);
    expect(
      declaredCsrfCookieName({
        ...endpoint,
        access: {
          kind: "required",
          requires: [{ dependsOn: undefined, kamskiKind: "csrf", name: "c" }],
        },
      } as never),
    ).toBeNull();
  });

  it("covers declared response and route compare", async () => {
    const endpoint = defineEndpoint(
      { auth: "public", method: "GET", output: schema, path: "/d" },
      async () => ({ ok: true }),
    );
    const ok = await declaredResponse(endpoint, Response.json({ ok: true }), {
      outputSchema: null,
      rawEssences: [],
    });
    expect(ok.status).toBe(200);
    const bad = await declaredResponse(endpoint, Response.json({ ok: "no" }), {
      outputSchema: schema,
      rawEssences: [],
    });
    expect(bad.status).toBe(500);
    expect(
      (
        await csvValueResponse(
          { ...endpoint, output: { columns: [], contentType: "text/csv" } } as never,
          {},
        )
      ).status,
    ).toBe(500);
    const post = defineEndpoint(
      { auth: "public", method: "POST", invalidates: [], output: schema, path: "/d" },
      async () => ({ ok: true }),
    );
    const entries = routeEntries([post, endpoint]);
    expect(entries.map((entry) => entry.method)).toEqual(["GET", "POST"]);
    expect(compareRouteEntries(entries[0] as never, entries[1] as never)).toBeLessThan(0);
    const dispatch = createDispatcher(entries, null);
    expect((await dispatch(new Request("http://x/d"))).status).toBe(200);
  });
});

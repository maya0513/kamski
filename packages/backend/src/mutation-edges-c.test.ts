import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  assertHeadersDeclaration,
  assertResponseHeadersDeclaration,
  assertSseDeclaration,
  normalizedResponseHeaders,
} from "./endpoints/declaration-checks-headers.ts";
import {
  assertDeclaredResponses,
  assertParamsDeclaration,
  assertRequirementOpenApi,
  requirementDependenciesProblem,
} from "./endpoints/declaration-checks.ts";
import {
  declaredCsrfCookieName,
  declaredErrorInfo,
  declaredResponse,
} from "./endpoints/declared-response.ts";
import { resolveRequirements } from "./endpoints/dispatch-shared.ts";
import { assertDeclaration } from "./endpoints/endpoint-declaration.ts";
import { defineEndpoint, defineRequirement, raw, socket } from "./index.ts";
import { readBodyValue } from "./endpoints/body.ts";

const ctx = "endpoint GET /x";

describe("headers declaration messages", () => {
  it("names the headers schema when undescribed", () => {
    expect(() => {
      assertHeadersDeclaration({ description: undefined } as never, ctx);
    }).toThrow("its headers schema");
  });

  it("reports a duplicated header in lower case", () => {
    expect(() => {
      assertHeadersDeclaration(v.object({ "X-Key": v.string(), "x-key": v.string() }), ctx);
    }).toThrow('declares input.headers with the header "x-key" more than once');
  });

  it("names the sse error schema when undescribed", () => {
    const output = {
      error: { description: undefined, run: () => ({ ok: true }) },
      events: { tick: v.object({ n: v.number() }) },
    };
    expect(() => {
      assertSseDeclaration(output as never, "GET", ctx);
    }).toThrow("its sse error schema");
  });
});

describe("response headers declaration messages", () => {
  it("rejects each malformed shape with its exact message", () => {
    expect(() => {
      assertResponseHeadersDeclaration([], "responseHeaders", ctx);
    }).toThrow("declares responseHeaders that is not an object naming its response headers");
    expect(() => {
      assertResponseHeadersDeclaration({ "bad name": "desc" }, "responseHeaders", ctx);
    }).toThrow("declares responseHeaders with an invalid header name: bad name");
    expect(() => {
      assertResponseHeadersDeclaration({ "X-A": "one", "x-a": "two" }, "responseHeaders", ctx);
    }).toThrow('declares responseHeaders with the header "x-a" more than once');
    expect(() => {
      assertResponseHeadersDeclaration({ "x-a": "" }, "responseHeaders", ctx);
    }).toThrow('declares responseHeaders header "x-a" without a non-empty description');
    expect(() => {
      assertResponseHeadersDeclaration({ "x-a": 42 }, "responseHeaders", ctx);
    }).toThrow(
      'declares responseHeaders header "x-a" that is neither a description nor a header declaration object',
    );
    expect(() => {
      assertResponseHeadersDeclaration({ "x-a": { bogus: true } }, "responseHeaders", ctx);
    }).toThrow('declares responseHeaders header "x-a" with the unknown field "bogus"');
    expect(() => {
      assertResponseHeadersDeclaration({ "x-a": { description: 42 } }, "responseHeaders", ctx);
    }).toThrow('declares responseHeaders header "x-a" without a non-empty description');
    expect(() => {
      assertResponseHeadersDeclaration({ "x-a": { description: "" } }, "responseHeaders", ctx);
    }).toThrow('declares responseHeaders header "x-a" without a non-empty description');
    expect(() => {
      assertResponseHeadersDeclaration({ "x-a": { required: "yes" } }, "responseHeaders", ctx);
    }).toThrow('declares responseHeaders header "x-a" with a required flag that is not a boolean');
  });

  it("normalizes a declaration without description", () => {
    expect(normalizedResponseHeaders({ "X-A": { required: true } })).toEqual({
      "x-a": { required: true },
    });
  });
});

describe("declaration checks", () => {
  it("flags a self dependency as out of order", () => {
    const req: Record<string, unknown> = { dependsOn: [], name: "self" };
    req.dependsOn = [req];
    expect(requirementDependenciesProblem([req] as never)).toEqual({
      dependency: "self",
      kind: "order",
      requirement: "self",
    });
  });

  it("throws a TypeError for a non-object params schema", () => {
    expect(() => {
      assertParamsDeclaration([{ kind: "param", name: "id" }], v.string(), ctx);
    }).toThrow(TypeError);
  });

  it("names declared error descriptions and their headers subject", () => {
    expect(() => {
      assertDeclaredResponses(
        { 418: { description: "", schema: v.object({ ok: v.boolean() }) } },
        "error responses",
        ctx,
      );
    }).toThrow("declares error responses for status 418 without a non-empty description");
    expect(() => {
      assertDeclaredResponses(
        {
          418: {
            description: "Teapot",
            headers: { "bad name": "desc" },
            schema: v.object({ ok: v.boolean() }),
          },
        },
        "error responses",
        ctx,
      );
    }).toThrow("declares error responses headers for status 418 with an invalid header name");
  });

  it("rejects a non-object scheme and an empty scheme type", () => {
    const base = { dependsOn: [], name: "guard" };
    expect(() => {
      assertRequirementOpenApi(
        { ...base, openapi: { securityScheme: { name: "apiKey", scheme: "nope" } } } as never,
        ctx,
      );
    }).toThrow('requirement "guard" declares an OpenAPI security scheme without a type');
    expect(() => {
      assertRequirementOpenApi(
        {
          ...base,
          openapi: { securityScheme: { name: "apiKey", scheme: { type: "" } } },
        } as never,
        ctx,
      );
    }).toThrow('requirement "guard" declares an OpenAPI security scheme without a type');
    expect(() => {
      assertRequirementOpenApi({ ...base, openapi: { description: "" } } as never, ctx);
    }).toThrow(
      'requirement "guard" declares an OpenAPI description that is not a non-empty string',
    );
  });
});

describe("endpoint declaration basics", () => {
  it("lists every method in the method error", () => {
    expect(() => {
      assertDeclaration({ method: "FETCH", output: {}, path: "/x" });
    }).toThrow(
      'endpoint method must be one of DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT: received "FETCH"',
    );
  });

  it("rejects a socket output whose send schema is missing", () => {
    const output = socket({ receive: v.object({ n: v.number() }), send: {} as never });
    expect(() =>
      defineEndpoint({ auth: "public", method: "GET", output, path: "/sock" }, () => undefined),
    ).toThrow("declares a socket output without message schemas");
  });

  it("accepts status 200 and 226 and rejects 299 and 300", () => {
    for (const status of [200, 226] as const) {
      const endpoint = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/x",
          status,
        },
        () => ({ ok: true }),
      );
      expect(endpoint.status).toBe(status);
    }
    for (const status of [299, 300]) {
      expect(() =>
        defineEndpoint(
          {
            auth: "public",
            method: "GET",
            output: v.object({ ok: v.boolean() }),
            path: "/x",
            status: status as never,
          },
          () => ({ ok: true }),
        ),
      ).toThrow(
        `declares status ${status}: a body output declares one of 200, 201, 202, 203, 206, 207, 208, and 226`,
      );
    }
  });

  it("does not treat a non-session requirement as the session for rate limiting", () => {
    const guard = defineRequirement<boolean, unknown>("guard", async () => ({
      ok: true as const,
      value: true,
    }));
    expect(() =>
      defineEndpoint(
        {
          auth: { requires: [guard] },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/x",
          rateLimits: [
            {
              key: "session",
              limit: 1,
              store: {
                scope: "process",
                consume: async () => ({}),
                peek: async () => ({}),
                record: async () => undefined,
                reset: async () => undefined,
              } as never,
              windowSeconds: 60,
            },
          ],
        },
        () => ({ ok: true }),
      ),
    ).toThrow('declares rateLimits[0] key "session" without a session requirement');
  });
});

describe("declared response marking", () => {
  const endpoint = defineEndpoint(
    {
      auth: "public",
      errors: { 418: raw(["text/plain"]) },
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: "/x",
    },
    () => ({ ok: true }),
  );
  const declarations = { outputSchema: v.object({ ok: v.boolean() }), rawEssences: [] };

  it("marks declared raw errors and leaves success unmarked", async () => {
    const error = await declaredResponse(
      endpoint,
      new Response("teapot", { headers: { "content-type": "text/plain" }, status: 418 }),
      declarations,
    );
    expect(error.status).toBe(418);
    expect(error.headers.get("x-kamski-declared-error")).toBe("1");
    const success = await declaredResponse(endpoint, Response.json({ ok: true }), declarations);
    expect(success.status).toBe(200);
    expect(success.headers.get("x-kamski-declared-error")).toBeNull();
  });

  it("rejects an undeclared status whatever its content type", async () => {
    const response = await declaredResponse(
      endpoint,
      new Response("nope", {
        headers: { "content-type": "Stryker was here!" },
        status: 499,
      }),
      declarations,
    );
    expect(response.status).toBe(500);
  });

  it("sorts declared error statuses ascending", () => {
    const many = defineEndpoint(
      {
        auth: "public",
        errors: {
          301: v.object({ ok: v.boolean() }),
          404: raw(["text/plain"]),
          500: v.object({ ok: v.boolean() }),
          503: raw(["text/html"]),
        },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/y",
      },
      () => ({ ok: true }),
    );
    expect(declaredErrorInfo(many)).toEqual({
      errorHeaders: {},
      errorStatuses: [301, 404, 500, 503],
      noContent: false,
      rawErrorStatuses: [404, 503],
      responseHeaders: [],
    });
  });
});

function endpointWith(requires: unknown[]): never {
  return {
    access: { kind: "required", requires },
    method: "GET",
    path: "/x",
  } as never;
}

describe("declared csrf cookie name", () => {
  it("finds the cookie name through dependencies and ignores other kinds", () => {
    const csrf = { dependsOn: [], kamskiCsrfCookieName: "csrf", kamskiKind: "csrf", name: "c" };
    const parent = { dependsOn: [csrf], name: "p" };
    expect(declaredCsrfCookieName(endpointWith([parent]))).toBe("csrf");
    const session = {
      dependsOn: [],
      kamskiCsrfCookieName: "nope",
      kamskiKind: "session",
      name: "s",
    };
    expect(declaredCsrfCookieName(endpointWith([session]))).toBeNull();
  });

  it("lists both cookie names when they differ", () => {
    const a = { dependsOn: [], kamskiCsrfCookieName: "a-cookie", kamskiKind: "csrf", name: "a" };
    const b = { dependsOn: [], kamskiCsrfCookieName: "b-cookie", kamskiKind: "csrf", name: "b" };
    expect(() => declaredCsrfCookieName(endpointWith([a, b]))).toThrow(
      "different cookie names (a-cookie, b-cookie)",
    );
  });
});

describe("requirement resolution dep values", () => {
  it("shares the frozen empty deps array when fresh deps are not requested", async () => {
    const seen: unknown[] = [];
    const make = (name: string): Record<string, unknown> => ({
      dependsOn: [],
      name,
      resolve: (_request: Request, _ctx: unknown, deps: unknown) => {
        seen.push(deps);
        return { ok: true, value: name };
      },
    });
    const entry = {
      endpoint: { access: { kind: "required", requires: [make("a"), make("b")] } },
    };
    const result = await resolveRequirements({
      ctx: {},
      entry: entry as never,
      freshEmptyDeps: false,
      request: new Request("http://x/"),
      trackDeps: true,
    });
    expect(result).toEqual({ values: ["a", "b"] });
    expect(seen[0]).toBe(seen[1]);
    expect(Object.isFrozen(seen[0])).toBe(true);
  });

  it("treats an empty deps option as no dependencies", async () => {
    let received: unknown = "unset";
    const resolver = async (...args: unknown[]): Promise<{ ok: true; value: boolean }> => {
      received = args.at(2);
      return { ok: true, value: true };
    };
    const req = defineRequirement<boolean, unknown>("guard", resolver as never, { deps: [] });
    const result = await req.resolve(new Request("http://x/"), {}, []);
    expect(result.ok).toBe(true);
    expect(received).toBeUndefined();
  });
});

describe("readBodyValue drain failure", () => {
  it("still answers 413 when the stream errors while draining", async () => {
    let pulls = 0;
    const chunk = new TextEncoder().encode(JSON.stringify({ text: "x".repeat(50) }));
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls === 1) {
          controller.enqueue(chunk);
        } else {
          controller.error(new Error("stream broke"));
        }
      },
    });
    const outcome = await readBodyValue(
      v.object({ text: v.string() }),
      new Request("http://x/echo", {
        body: stream,
        duplex: "half",
        headers: { "content-type": "application/json" },
        method: "POST",
      } as RequestInit),
      { arrayKeys: new Set(), maxBodyBytes: 10 },
    );
    expect(outcome.response?.status).toBe(413);
    await expect(outcome.response?.json()).resolves.toEqual({ error: "payload_too_large" });
  });
});

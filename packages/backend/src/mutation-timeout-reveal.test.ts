import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineEndpoint, generateOpenApi, raw, withResponse } from "./index.ts";
import { entryOf, epWith, okHandler } from "./dispatch.test-helpers.ts";
import { declarationState } from "./endpoints/declaration-state.ts";
import { declaredResponse } from "./endpoints/declared-response.ts";
import { validatedInput } from "./endpoints/dispatch-input.ts";
import { endpointContext, validationFailedResponse } from "./endpoints/dispatch-shared.ts";
import { handlerResultResponse } from "./endpoints/handler-result.ts";
import { settleRateLimits } from "./endpoints/rate-limit.ts";
import { responsesFromParts, statusDescription } from "./build/openapi-access.ts";
import { schemaToJsonSchema } from "./build/openapi-schema.ts";

const schema = v.object({ ok: v.boolean() });
const options = { notifyInvalidEvent: () => undefined };

describe("declaration state revealed by the timeout fix", () => {
  it("refuses x-request-id as a declared response header", () => {
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: schema,
          path: "/x",
          responseHeaders: { "x-request-id": "Request id" },
        },
        okHandler,
      ),
    ).toThrow(
      'declares responseHeaders with the header "x-request-id": the framework owns that header',
    );
  });

  it("finds the session requirement after other requirements", () => {
    const endpoint = {
      access: {
        kind: "required",
        requires: [{ kamskiKind: "guard" }, { kamskiKind: "session" }],
      },
      input: {},
      method: "GET",
      output: schema,
      path: "/x",
      rateLimits: undefined,
    };
    expect(declarationState(endpoint as never).sessionIndex).toBe(1);
  });

  it("names the endpoint in rate limit declaration errors", () => {
    const endpoint = {
      access: { kind: "public" },
      input: {},
      method: "POST",
      output: schema,
      path: "/submit",
      rateLimits: [{ key: "ip", limit: 0, store: {}, windowSeconds: 60 }],
    };
    expect(() => declarationState(endpoint as never)).toThrow(
      "endpoint POST /submit declares rateLimits[0].limit 0: the limit is a positive integer",
    );
  });
});

describe("declared responses revealed by the timeout fix", () => {
  const endpoint = defineEndpoint(
    {
      auth: "public",
      errors: {
        302: v.object({ error: v.literal("moved") }),
        409: v.null(),
      },
      method: "GET",
      output: schema,
      path: "/x",
    },
    okHandler,
  );
  const declarations = { outputSchema: schema, rawEssences: [] };

  it("accepts a whitespace-only body for a declared null error", async () => {
    const response = await declaredResponse(
      endpoint,
      new Response(" ", { headers: { "content-type": "application/json" }, status: 409 }),
      declarations,
    );
    expect(response.status).toBe(409);
    expect(response.headers.get("x-kamski-declared-error")).toBe("1");
    await expect(response.text()).resolves.toBe(" ");
  });

  it("passes only undeclared redirects with a location through", async () => {
    const declared = await declaredResponse(
      endpoint,
      Response.json({ error: "other" }, { headers: { location: "/elsewhere" }, status: 302 }),
      declarations,
    );
    expect(declared.status).toBe(500);
    await expect(declared.json()).resolves.toEqual({ error: "response_validation_failed" });
    const undeclaredError = await declaredResponse(
      endpoint,
      new Response(null, { headers: { location: "/elsewhere" }, status: 400 }),
      declarations,
    );
    expect(undeclaredError.status).toBe(500);
    await expect(undeclaredError.json()).resolves.toEqual({
      error: "response_validation_failed",
    });
    const redirect = new Response(null, { headers: { location: "/elsewhere" }, status: 302 });
    const passed = await declaredResponse(
      defineEndpoint({ auth: "public", method: "GET", output: schema, path: "/open" }, okHandler),
      redirect,
      declarations,
    );
    expect(passed).toBe(redirect);
    expect(passed.headers.get("location")).toBe("/elsewhere");
  });
});

describe("dispatch plumbing revealed by the timeout fix", () => {
  it("does not add a body value when no body is declared", async () => {
    const result = await validatedInput(
      epWith(okHandler),
      {},
      new Request("http://localhost/x", { method: "POST" }),
      new Uint8Array([123]),
      1024,
    );
    if (!("value" in result)) {
      throw new Error("input must validate");
    }
    expect(Object.hasOwn(result.value, "body")).toBe(false);
    expect(result.value).toEqual({ headers: {}, params: {}, query: {} });
  });

  it("answers validation failures as json and names endpoints exactly", async () => {
    const response = validationFailedResponse([
      { code: "invalid_type", message: "bad", params: {}, path: ["body"] },
    ] as never);
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    await expect(response.text()).resolves.toBe(
      '{"error":"validation_failed","issues":[{"code":"invalid_type","message":"bad","params":{},"path":["body"]}]}',
    );
    expect(endpointContext(epWith(okHandler))).toBe("endpoint GET /x");
  });
});

describe("handler results revealed by the timeout fix", () => {
  it("does not invent a set-cookie header for a plain result", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: schema,
        path: "/x",
        responseHeaders: { "x-a": { required: false } },
      },
      okHandler,
    );
    const response = await handlerResultResponse(endpoint, { ok: true }, options);
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it("does not attach supplied headers to a non-json failure", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: raw("text/plain"),
        path: "/raw",
        responseHeaders: { "x-a": { required: true } },
      },
      async () => new Response("hi", { headers: { "content-type": "text/plain" } }),
    );
    const response = await handlerResultResponse(
      endpoint,
      withResponse("hi", { headers: { "x-a": "1" } }),
      options,
    );
    expect(response.status).toBe(500);
    expect(response.headers.get("x-a")).toBeNull();
    await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("validates a directly returned json response against the output schema", async () => {
    const response = await handlerResultResponse(
      epWith(okHandler),
      Response.json({ ok: "no" }),
      options,
    );
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
  });
});

async function settleCase(status: number, declared: boolean): Promise<string[]> {
  const calls: string[] = [];
  const store = {
    scope: "process",
    consume: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
    peek: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
    record: async (key: string): Promise<void> => {
      calls.push(`record:${key}`);
    },
    reset: async (key: string): Promise<void> => {
      calls.push(`reset:${key}`);
    },
  };
  await settleRateLimits({
    now: 1000,
    prepared: [
      {
        kind: "ready",
        key: "k",
        rateLimit: { count: "failures", resetOnSuccess: true, windowMs: 60_000 },
        store,
      },
    ] as never,
    response: new Response(null, {
      headers: declared ? { "x-kamski-declared-error": "1" } : {},
      status,
    }),
    successStatus: 200,
  });
  return calls;
}

describe("rate limit settling revealed by the timeout fix", () => {
  it("records only declared errors at or above 400", async () => {
    await expect(settleCase(400, true)).resolves.toEqual(["record:k"]);
    await expect(settleCase(401, true)).resolves.toEqual(["record:k"]);
    await expect(settleCase(200, true)).resolves.toEqual(["reset:k"]);
    await expect(settleCase(500, false)).resolves.toEqual([]);
  });
});

describe("openapi revealed by the timeout fix", () => {
  it("describes status 200 as OK", () => {
    expect(statusDescription(200)).toBe("OK");
    expect(statusDescription(206)).toBe("Partial content");
  });

  it("drops the generic validation description beside a real one", () => {
    const responses = responsesFromParts(
      new Map([[400, [{ description: "Validation failed" }, { description: "Real reason" }]]]),
    );
    expect(responses["400"]?.description).toBe("Real reason");
  });

  it("omits an undeclared merged header description", () => {
    const responses = responsesFromParts(
      new Map([
        [
          200,
          [
            {
              description: "OK",
              headers: { "x-a": { required: true, schema: { type: "string" } } },
            },
          ],
        ],
      ]),
    );
    const headers = responses["200"]?.headers as Record<string, Record<string, unknown>>;
    expect(Object.hasOwn(headers["x-a"] ?? {}, "description")).toBe(false);
    expect(headers["x-a"]).toEqual({ required: true, schema: { type: "string" } });
  });

  it("keeps object properties enumerable and configurable", () => {
    const converted = schemaToJsonSchema(v.object({ name: v.string() }));
    const properties = converted.properties as Record<string, unknown>;
    expect(Object.keys(properties)).toEqual(["name"]);
    expect(Object.getOwnPropertyDescriptor(properties, "name")).toMatchObject({
      configurable: true,
      enumerable: true,
      writable: true,
    });
    expect(JSON.stringify(converted)).toContain('"name"');
  });

  it("does not add requirements to a public operation", () => {
    const endpoint = defineEndpoint(
      { auth: "public", method: "GET", output: schema, path: "/open" },
      okHandler,
    );
    const document = generateOpenApi([entryOf(endpoint)], { title: "T", version: "0" }) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const operation = document.paths["/open"]?.get;
    expect(operation).not.toHaveProperty("x-kamski-requirements");
    expect(operation).not.toHaveProperty("x-kamski-rate-limits");
    expect(operation?.responses).toMatchObject({ "200": { description: "OK" } });
  });
});

import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, dispatchRequest, defineEndpoint } from "./index.ts";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";
import { documentOf, makeApp, operationOf, type Operation } from "./openapi.test-helpers.ts";
import { cookiePair } from "./session.test-helpers.ts";

function errorSchema(code: string): unknown {
  return {
    properties: { error: { const: code } },
    required: ["error"],
    type: "object",
  };
}

function responseSchema(operation: Operation, status: string): unknown {
  return operation.responses[status]?.content["application/json"]?.schema;
}

async function expectError(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  await expect(response.json()).resolves.toEqual({ error: code });
}

describe("generateOpenApi framework error responses", () => {
  it("lists exactly the framework responses each declaration can produce", () => {
    const { routes } = makeApp(),
      doc = documentOf(routes);
    expect(Object.keys(operationOf(doc, "/health", "get").responses)).toEqual([
      "200",
      "404",
      "500",
    ]);
    expect(Object.keys(operationOf(doc, "/me", "get").responses)).toEqual([
      "200",
      "401",
      "404",
      "500",
    ]);
    expect(Object.keys(operationOf(doc, "/profile", "post").responses)).toEqual([
      "200",
      "400",
      "401",
      "403",
      "404",
      "413",
      "415",
      "500",
    ]);
    expect(Object.keys(operationOf(doc, "/echo", "post").responses)).toEqual([
      "200",
      "400",
      "403",
      "404",
      "413",
      "415",
      "500",
    ]);
    const query = v.object({ q: v.optional(v.string()) }),
      search = defineEndpoint(
        {
          auth: "public",
          input: { query },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/search",
        },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      ),
      searchDoc = documentOf([entryOf(search)]);
    expect(Object.keys(operationOf(searchDoc, "/search", "get").responses)).toEqual([
      "200",
      "400",
      "404",
      "500",
    ]);
  });
  it("describes each error body in the shape the dispatcher returns", () => {
    const { routes } = makeApp(),
      doc = documentOf(routes),
      profile = operationOf(doc, "/profile", "post");
    expect(responseSchema(profile, "400")).toMatchObject({
      properties: { error: { const: "validation_failed" } },
      required: ["error", "issues"],
      type: "object",
    });
    expect(responseSchema(profile, "401")).toEqual(errorSchema("unauthorized"));
    expect(responseSchema(profile, "403")).toEqual(errorSchema("csrf_failed"));
    expect(responseSchema(profile, "404")).toEqual(errorSchema("not_found"));
    expect(responseSchema(profile, "413")).toEqual(errorSchema("payload_too_large"));
    expect(responseSchema(profile, "415")).toEqual(errorSchema("unsupported_media_type"));
    expect(responseSchema(profile, "500")).toEqual({
      properties: { error: { enum: ["internal_error", "response_validation_failed"] } },
      required: ["error"],
      type: "object",
    });
    expect(profile.responses["401"]?.description).toBe("Unauthorized");
    expect(profile.responses["403"]?.description).toBe(
      "CSRF verification failed; Native form submission not accepted",
    );
    expect(profile.responses["404"]?.description).toBe("Not found");
    expect(profile.responses["413"]?.description).toBe("Payload too large");
    expect(profile.responses["415"]?.description).toBe("Unsupported media type");
    expect(profile.responses["500"]?.description).toBe("Internal server error");
  });
  it("names the precondition statuses an optimistic concurrency endpoint declares", () => {
    const ifMatch = v.optional(v.string()),
      guarded = defineEndpoint(
        {
          auth: "public",
          errors: {
            412: v.object({ error: v.literal("version_conflict") }),
            428: v.object({ error: v.literal("if_match_required") }),
          },
          input: { headers: v.object({ "if-match": ifMatch }) },
          invalidates: [],
          method: "PUT",
          output: v.object({ ok: v.boolean() }),
          path: "/guarded",
        },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      ),
      operation = operationOf(documentOf([entryOf(guarded)]), "/guarded", "put");
    expect(operation.responses["412"]?.description).toBe("Precondition failed");
    expect(operation.responses["428"]?.description).toBe("Precondition required");
  });
  it("lists the declared rate limit response with Retry-After and the policy extension", () => {
    const limited = defineEndpoint(
        {
          auth: "public",
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/limited",
          rateLimits: [
            {
              count: "failures" as const,
              key: () => "fixed",
              limit: 5,
              store: createMemoryRateLimitStore(),
              windowSeconds: 900,
            },
            {
              key: "ip" as const,
              limit: 20,
              onMissingIp: "shared" as const,
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      ),
      operation = operationOf(documentOf([entryOf(limited)]), "/limited", "post");
    expect(Object.keys(operation.responses)).toEqual(["200", "403", "404", "429", "500"]);
    expect(responseSchema(operation, "429")).toEqual(errorSchema("rate_limited"));
    expect(operation.responses["429"]?.description).toBe("Too many requests.");
    expect(operation.responses["429"]?.headers?.["retry-after"]).toEqual({
      description: "Seconds to wait before retrying.",
      required: true,
      schema: { type: "string" },
    });
    expect(operation.responses["429"]?.headers?.["x-kamski-declared-error"]).toEqual({
      description: "Marks a response produced from the declared error shape.",
      required: true,
      schema: { const: "1", type: "string" },
    });
    expect(operation["x-kamski-rate-limits"]).toEqual([
      { count: "failures", key: "custom", limit: 5, windowSeconds: 900 },
      { count: "requests", key: "ip", limit: 20, onMissingIp: "shared", windowSeconds: 60 },
    ]);
  });
});

describe("generateOpenApi dispatcher agreement", () => {
  it("matches the dispatcher status and error code for every framework failure", async () => {
    const { routes, sessions } = makeApp(),
      doc = documentOf(routes),
      dispatch = createDispatcher(routes, null),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      scheme = doc.components?.securitySchemes.sessionCookie,
      profile = operationOf(doc, "/profile", "post"),
      csrfParameter = profile.parameters?.find((parameter) => parameter.in === "header"),
      profileBody = JSON.stringify({ name: "Ada" });
    expect(setCookie.startsWith(`${scheme?.name}=`)).toBe(true);
    expect(csrfParameter?.name).toBe("x-csrf-token");
    await expectError(await dispatch(new Request("http://localhost/me")), 401, "unauthorized");
    const csrfRequest = new Request("http://localhost/profile", {
      body: profileBody,
      headers: { "content-type": "application/json", cookie: pair },
      method: "POST",
    });
    await expectError(await dispatch(csrfRequest), 403, "csrf_failed");
    const invalid = await dispatch(
      new Request("http://localhost/echo", {
        body: JSON.stringify({ text: 1 }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(invalid.status).toBe(400);
    const invalidBody = (await invalid.json()) as { error: string; issues: unknown[] };
    expect(invalidBody.error).toBe("validation_failed");
    expect(Array.isArray(invalidBody.issues)).toBe(true);
    const tooLarge = await dispatchRequest(
      routes,
      new Request("http://localhost/echo", {
        body: JSON.stringify({ text: "a long enough text" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
      { ctx: null, maxBodyBytes: 8 },
    );
    if (tooLarge === null) {
      throw new Error("expected a response for the oversized body");
    }
    await expectError(tooLarge, 413, "payload_too_large");
    await expectError(
      await dispatch(
        new Request("http://localhost/echo", {
          body: "plain text",
          headers: { "content-type": "text/plain" },
          method: "POST",
        }),
      ),
      415,
      "unsupported_media_type",
    );
    await expectError(await dispatch(new Request("http://localhost/missing")), 404, "not_found");
    await expectError(
      await dispatch(new Request("http://localhost/health", { method: "POST" })),
      404,
      "not_found",
    );
    await expectError(await dispatch(new Request("http://localhost/boom")), 500, "internal_error");
    await expectError(
      await dispatch(new Request("http://localhost/bad-output")),
      500,
      "response_validation_failed",
    );
    const me = await dispatch(new Request("http://localhost/me", { headers: { cookie: pair } }));
    expect(me.status).toBe(200);
    await expect(me.json()).resolves.toEqual({ userId: "7" });
    const token = await sessions.issueCsrfToken(session.id),
      updated = await dispatch(
        new Request("http://localhost/profile", {
          body: profileBody,
          headers: {
            "content-type": "application/json",
            cookie: pair,
            [csrfParameter?.name ?? "x-csrf-token"]: token,
          },
          method: "POST",
        }),
      );
    expect(updated.status).toBe(200);
    await expect(updated.json()).resolves.toEqual({ name: "Ada" });
  });
});

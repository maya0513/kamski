import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { generateOpenApi } from "./build/openapi.ts";
import { defineEndpoint, defineRequirement, multipart, socket, sse } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { documentOf, makeApp, operationOf } from "./openapi.test-helpers.ts";

const undescribed = { description: undefined };

const scheme = (name: string, header: string): Record<string, unknown> => ({
  access: {
    kind: "required",
    requires: [
      {
        name,
        openapi: {
          securityScheme: {
            name: "apiKey",
            scheme: { in: "header", name: header, type: "apiKey" },
          },
        },
      },
    ],
  },
});

function fabricated(endpoint: Record<string, unknown>): never {
  return {
    endpoint: {
      access: { kind: "public" },
      errors: undefined,
      input: {},
      output: v.object({ ok: v.boolean() }),
      responseHeaders: {},
      status: 200,
      ...endpoint,
    },
    method: "GET",
    path: "/x",
    segments: [{ kind: "static", value: "x" }],
  } as never;
}

function docOf(endpoint: Record<string, unknown>): Record<string, never> {
  return generateOpenApi([fabricated(endpoint)], { title: "T", version: "0" }) as never;
}

describe("openapi framework response parts", () => {
  it("adds unauthorized and csrf parts for session endpoints", () => {
    const { routes } = makeApp(),
      doc = documentOf(routes),
      profile = operationOf(doc, "/profile", "post");
    expect(profile.responses["401"]?.description).toBe("Unauthorized");
    expect(profile.responses["403"]?.description).toBe(
      "CSRF verification failed; Native form submission not accepted",
    );
    const health = operationOf(doc, "/health", "get");
    expect(health.responses).not.toHaveProperty("401");
    expect(health.responses).not.toHaveProperty("403");
    expect(health.responses).not.toHaveProperty("400");
  });

  it("adds a validation part when only headers are declared", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { headers: v.object({ "x-key": v.string() }) },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/headed",
      },
      () => ({ ok: true }),
    );
    const doc = documentOf([entryOf(endpoint)]);
    expect(operationOf(doc, "/headed", "get").responses).toHaveProperty("400");
  });
});

describe("openapi operation description", () => {
  it("joins requirement descriptions and omits empty metadata", () => {
    const first = defineRequirement<boolean, unknown>(
        "first",
        async () => ({
          ok: true as const,
          value: true,
        }),
        { openapi: { description: "First guard." } },
      ),
      second = defineRequirement<boolean, unknown>(
        "second",
        async () => ({
          ok: true as const,
          value: true,
        }),
        { openapi: { description: "Second guard." } },
      ),
      endpoint = defineEndpoint(
        {
          auth: { requires: [first, second] },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/guarded",
        },
        () => ({ ok: true }),
      ),
      doc = documentOf([entryOf(endpoint)]),
      operation = operationOf(doc, "/guarded", "get") as unknown as Record<string, unknown>;
    expect(operation.description).toBe("First guard. Second guard.");
    expect(operation["x-kamski-requirements"]).toEqual([
      { description: "First guard.", name: "first" },
      { description: "Second guard.", name: "second" },
    ]);

    const open = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/open" },
      () => ({ ok: true }),
    );
    const openOperation = operationOf(
      documentOf([entryOf(open)]),
      "/open",
      "get",
    ) as unknown as Record<string, unknown>;
    expect(openOperation).not.toHaveProperty("description");
    expect(openOperation).not.toHaveProperty("x-kamski-requirements");
  });
});

describe("openapi body media types", () => {
  it("uses multipart and json media types as declared", () => {
    const uploadBody = multipart(v.object({ title: v.string() }));
    const upload = defineEndpoint(
      {
        auth: "public",
        input: { body: uploadBody },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/upload",
      },
      () => ({ ok: true }),
    );
    const uploadDoc = documentOf([entryOf(upload)]) as unknown as {
      paths: Record<string, Record<string, { requestBody: { content: Record<string, unknown> } }>>;
    };
    expect(Object.keys(uploadDoc.paths["/upload"]?.post?.requestBody.content ?? {})).toEqual([
      "multipart/form-data",
    ]);

    const json = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ title: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/json",
      },
      () => ({ ok: true }),
    );
    const jsonDoc = documentOf([entryOf(json)]) as unknown as {
      paths: Record<string, Record<string, { requestBody: { content: Record<string, unknown> } }>>;
    };
    expect(Object.keys(jsonDoc.paths["/json"]?.post?.requestBody.content ?? {})).toEqual([
      "application/json",
    ]);
  });

  it("names the body kind when its schema is undescribed", () => {
    expect(() => docOf({ input: { body: undescribed } })).toThrow("its JSON body schema");
    expect(() =>
      docOf({ input: { body: { kamskiMultipart: true, schema: undescribed } } }),
    ).toThrow("its multipart body schema");
  });
});

describe("openapi undescribed subjects", () => {
  it("names the output, sse event and error schemas", () => {
    expect(() => docOf({ output: undescribed })).toThrow("its output schema");
    expect(() => docOf({ output: sse({ tick: undescribed as never }) })).toThrow(
      'its sse event "tick" schema',
    );
    expect(() =>
      docOf({ errors: { 418: { description: "Teapot", schema: undescribed } } }),
    ).toThrow("its error schema for status 418");
  });

  it("names a conflicting security scheme", () => {
    expect(() =>
      generateOpenApi([fabricated(scheme("a", "x-a")), fabricated(scheme("b", "x-b"))], {
        title: "T",
        version: "0",
      }),
    ).toThrow('declares the OpenAPI security scheme "apiKey" with a definition that differs');
  });
});

describe("openapi rate limit and socket metadata", () => {
  it("omits onMissingIp when undeclared", () => {
    const doc = docOf({
      rateLimits: [{ count: "requests", keyKind: "custom", limit: 3, windowSeconds: 60 }],
    }) as unknown as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const limits = doc.paths["/x"]?.get?.["x-kamski-rate-limits"] as Record<string, unknown>[];
    expect(limits).toHaveLength(1);
    expect(Object.hasOwn(limits[0] ?? {}, "onMissingIp")).toBe(false);
  });
});

describe("openapi socket response media type", () => {
  it("describes the upgrade response as application/json", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
        path: "/sock",
      },
      () => undefined,
    );
    const doc = documentOf([entryOf(endpoint)]) as unknown as {
      paths: Record<
        string,
        Record<string, { responses: Record<string, { content: Record<string, unknown> }> }>
      >;
    };
    expect(Object.keys(doc.paths["/sock"]?.get?.responses["200"]?.content ?? {})).toEqual([
      "application/json",
    ]);
  });
});

describe("openapi session and csrf framework parts", () => {
  it("adds 401 and 403 for fabricated session and csrf requirements", () => {
    const doc = docOf({
      access: {
        kind: "required",
        requires: [
          { kamskiCookieName: "sid", kamskiKind: "session", name: "session" },
          { kamskiHeaderName: "x-csrf", kamskiKind: "csrf", name: "csrf" },
        ],
      },
    }) as unknown as {
      paths: Record<string, Record<string, { responses: Record<string, { description: string }> }>>;
    };
    const responses = doc.paths["/x"]?.get?.responses ?? {};
    expect(responses["401"]?.description).toBe("Unauthorized");
    expect(responses["403"]?.description).toBe("CSRF verification failed");
  });
});

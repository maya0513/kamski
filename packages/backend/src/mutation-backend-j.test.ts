import { describe, expect, it } from "vite-plus/test";
import { defineCacheTag } from "@kamski-js/core";
import { makeSchema, v } from "@kamski-js/validation";
import {
  createDispatcher,
  defineEndpoint,
  defineRequirement,
  paginateQuery,
  raw,
  socket,
  sse,
} from "./index.ts";
import {
  assertCacheInvalidationDeclaration,
  invalidateAfterSuccess,
} from "./endpoints/cache-invalidation.ts";
import { assertSocketResponseHeadersDeclaration } from "./endpoints/declaration-checks-headers.ts";
import {
  assertDeclaredResponses,
  assertParamsDeclaration,
  requirementDependenciesProblem,
} from "./endpoints/declaration-checks.ts";
import { assertOutputSchema } from "./endpoints/endpoint-declaration-output.ts";
import {
  formDocumentResponse,
  htmlErrorResponse,
  isFormNavigation,
  requestTransport,
  transportRefusal,
} from "./endpoints/transport.ts";
import { assertTransportDeclaration } from "./endpoints/transport-declaration.ts";

const okOutput = v.object({ ok: v.boolean() });
const booksTag = defineCacheTag("books");
const coerceMessage = v.object({ n: v.coerce.number() });
const okResolve = () => ({ ok: true as const, value: 1 });

function endpointWith(
  extra: Record<string, unknown>,
  handler: unknown = async () => ({ ok: true }),
) {
  return defineEndpoint(
    { auth: "public", method: "GET", output: okOutput, path: "/x", ...extra } as never,
    handler as never,
  );
}

describe("negative bounds and declaration labels", () => {
  it("rejects negative pagination bounds by name", () => {
    expect(() => paginateQuery([], { page: -1 })).toThrow(
      "paginate page must be a positive integer",
    );
    expect(() => paginateQuery([], { perPage: -1 })).toThrow(
      "paginate perPage must be a positive integer",
    );
    expect(() => paginateQuery([], {}, { defaultPerPage: -1 })).toThrow(
      "pagination defaultPerPage must be a positive integer",
    );
    expect(() => paginateQuery([], {}, { maxPerPage: -1 })).toThrow(
      "pagination maxPerPage must be a positive integer",
    );
    expect(() => createDispatcher([], null, { maxBodyBytes: -1 })).toThrow(
      "maxBodyBytes must be a positive integer",
    );
  });

  it("names the raw media type, the requirement shape, and the auth shape", () => {
    expect(() => raw("text/plain ; charset=utf-8 ")).toThrow(
      "raw content type must be a media type",
    );
    const plain = defineRequirement("plain", () => ({ ok: true as const, value: 1 }));
    expect(Object.hasOwn(plain, "openapi")).toBe(false);
    for (const requires of [
      ["x"],
      [{ name: 1, resolve: () => ({ ok: true, value: 1 }) }],
      [{ name: "x", resolve: 1 }],
    ]) {
      expect(() => endpointWith({ auth: { requires } })).toThrow("must declare auth");
    }
  });

  it("rejects the form transport beside streaming outputs", () => {
    for (const output of [
      sse({ tick: v.object({ n: v.number() }) }),
      socket({ receive: v.object({}), send: v.object({}) }),
    ]) {
      expect(() =>
        assertTransportDeclaration({
          context: "endpoint POST /submit",
          declaredIdempotency: undefined,
          declaredWebhook: undefined,
          options: {
            auth: "public",
            formResponse: { redirect: "/done" },
            invalidates: [],
            method: "POST",
            output,
            path: "/submit",
            transport: ["form"],
          } as never,
          segments: [],
        }),
      ).toThrow("streaming or file output");
    }
  });

  it("names params, output, socket message, and responseHeaders in declaration errors", () => {
    const undescribed = makeSchema(() => ({ ok: true, value: {} }));
    expect(() => {
      assertParamsDeclaration([], undescribed, "endpoint GET /x");
    }).toThrow("declares its params schema without a description");
    expect(() =>
      assertDeclaredResponses(
        { 404: v.object({ n: v.coerce.number() }) },
        "errors",
        "endpoint GET /x",
      ),
    ).toThrow("uses v.coerce in output");
    expect(() =>
      assertDeclaredResponses(
        { 404: { schema: v.object({ n: v.coerce.number() }) } },
        "errors",
        "endpoint GET /x",
      ),
    ).toThrow("uses v.coerce in output");
    expect(() =>
      assertDeclaredResponses({ 404: v.object({ f: v.file() }) }, "errors", "endpoint GET /x"),
    ).toThrow("declares v.file in output");
    expect(() => {
      assertOutputSchema(
        {
          method: "GET",
          output: socket({ receive: coerceMessage, send: v.object({}) }),
          path: "/ws",
        } as never,
        "endpoint GET /ws",
      );
    }).toThrow("uses v.coerce in output");
    expect(() => {
      assertOutputSchema(
        {
          method: "GET",
          output: socket({ receive: undescribed, send: v.object({}) }),
          path: "/ws",
        } as never,
        "endpoint GET /ws",
      );
    }).toThrow("declares its socket message schema without a description");
    expect(() => assertSocketResponseHeadersDeclaration({ "x-a": 42 }, "endpoint GET /ws")).toThrow(
      'declares responseHeaders header "x-a"',
    );
  });

  it("reports a later namesake as missing, not as an instance mismatch", () => {
    const problem = requirementDependenciesProblem([
      { dependsOn: [{ name: "x", resolve: okResolve }], name: "a", resolve: okResolve },
      { name: "x", resolve: okResolve },
    ] as never);
    expect(problem).toEqual({ dependency: "x", kind: "missing", requirement: "a" });
  });
});

describe("cache invalidation messages and success shape", () => {
  it("names the endpoint in every invalidation declaration error", async () => {
    expect(() =>
      assertCacheInvalidationDeclaration({
        context: "endpoint POST /x",
        declared: undefined,
        method: "POST",
        output: okOutput,
      }),
    ).toThrow("endpoint POST /x must declare invalidates");
    expect(() =>
      assertCacheInvalidationDeclaration({
        context: "endpoint POST /x",
        declared: ["books"],
        method: "POST",
        output: okOutput,
      }),
    ).toThrow("endpoint POST /x invalidates must list cache tags declared with defineCacheTag()");
    const endpoint = endpointWith({ invalidates: () => "books", method: "POST" });
    await expect(
      invalidateAfterSuccess({
        endpoint,
        input: {},
        invalidateCache: async () => undefined,
        response: new Response(null, { status: 200 }),
        result: { ok: true },
      }),
    ).rejects.toThrow("endpoint POST /x invalidates must return an array of cache tags");
    const tagged = endpointWith({ invalidates: [booksTag], method: "POST" });
    await expect(
      invalidateAfterSuccess({
        endpoint: tagged,
        input: {},
        invalidateCache: undefined,
        response: new Response(null, { status: 200 }),
        result: { ok: true },
      }),
    ).rejects.toThrow("endpoint POST /x declares cache invalidation but no page cache is bound");
    const stringTagged = {
      invalidates: ["books"],
      method: "POST",
      path: "/x",
      status: 200,
    } as never;
    await expect(
      invalidateAfterSuccess({
        endpoint: stringTagged,
        input: {},
        invalidateCache: async () => undefined,
        response: new Response(null, { status: 200 }),
        result: { ok: true },
      }),
    ).rejects.toThrow("endpoint POST /x invalidates must list cache tags");
    const undeclared = { method: "POST", path: "/x", status: 200 } as never;
    await expect(
      invalidateAfterSuccess({
        endpoint: undeclared,
        input: {},
        invalidateCache: async () => undefined,
        response: new Response(null, { status: 200 }),
        result: { ok: true },
      }),
    ).rejects.toThrow("endpoint POST /x must declare invalidates");
  });

  it("does not invalidate for a declared-error redirect", async () => {
    const tagged = endpointWith({ invalidates: [booksTag], method: "POST" });
    const invalidated: string[][] = [];
    await invalidateAfterSuccess({
      endpoint: tagged,
      input: {},
      invalidateCache: async (tags) => {
        invalidated.push([...tags]);
      },
      response: new Response(null, {
        headers: { location: "/done", "x-kamski-declared-error": "1" },
        status: 303,
      }),
      result: { ok: true },
    });
    expect(invalidated).toEqual([]);
  });
});

describe("transport classification and html errors", () => {
  it("classifies multipart form posts and refuses the other shapes", () => {
    const formEndpoint = endpointWith({
      formResponse: { redirect: "/done" },
      invalidates: [],
      method: "POST",
      transport: ["fetch", "form"],
    });
    const multipart = new Request("http://localhost/x", {
      headers: { accept: "text/html", "content-type": "multipart/form-data; boundary=b" },
      method: "POST",
    });
    expect(requestTransport(multipart)).toBe("form");
    expect(isFormNavigation(formEndpoint, multipart)).toBe(true);
    const jsonPost = new Request("http://localhost/x", {
      headers: { accept: "text/html", "content-type": "application/json" },
      method: "POST",
    });
    expect(requestTransport(jsonPost)).toBe("fetch");
    expect(isFormNavigation(formEndpoint, jsonPost)).toBe(false);
    const getForm = new Request("http://localhost/x", {
      headers: { "sec-fetch-mode": "navigate" },
    });
    expect(isFormNavigation(endpointWith({}), getForm)).toBe(false);
    const fetchOnly = endpointWith({ invalidates: [], method: "POST" });
    expect(isFormNavigation(fetchOnly, multipart)).toBe(false);
  });

  it("escapes html errors and lists issues without stray text", async () => {
    const plain = await htmlErrorResponse(500, 'a & "b"').text();
    expect(plain).toContain("a &amp; &quot;b&quot;");
    expect(plain).not.toContain("<ul>");
    expect(plain).not.toContain("Stryker");
    const listed = await htmlErrorResponse(400, "bad", ["one", "two"]).text();
    expect(listed).toContain("<ul><li>one</li><li>two</li></ul>");
  });

  it("reports refused transports as non-form with the exact issue body", async () => {
    const fetchOnly = endpointWith({ invalidates: [], method: "POST" });
    const formRequest = new Request("http://localhost/x", {
      headers: { "sec-fetch-mode": "navigate" },
      method: "POST",
    });
    const refusedForm = transportRefusal(fetchOnly, formRequest);
    expect(refusedForm.formNavigation).toBe(false);
    expect(refusedForm.response?.status).toBe(403);
    const formOnly = endpointWith({
      formResponse: { redirect: "/done" },
      invalidates: [],
      method: "POST",
      transport: ["form"],
    });
    const fetchRequest = new Request("http://localhost/x", { method: "POST" });
    const refusedFetch = transportRefusal(formOnly, fetchRequest);
    expect(refusedFetch.formNavigation).toBe(false);
    await expect(refusedFetch.response?.json()).resolves.toEqual({
      error: "transport_not_accepted",
      issues: [
        {
          code: "transport_not_accepted",
          message:
            "endpoint POST /x does not accept the fetch transport: submit it as a native form",
          params: { transport: "fetch" },
          path: [],
        },
      ],
    });
  });

  it("renders only named issues in a form document error", async () => {
    const formEndpoint = endpointWith({
      formResponse: { redirect: "/done" },
      invalidates: [],
      method: "POST",
      transport: ["fetch", "form"],
    });
    const withIssues = Response.json(
      {
        error: "validation_failed",
        issues: [{ message: "named" }, { code: "x" }, { message: "" }],
      },
      { status: 400 },
    );
    const rendered = await formDocumentResponse(formEndpoint, {}, withIssues);
    const html = await rendered.text();
    expect(html).toContain("<li>named</li>");
    expect(html).not.toContain("<li></li>");
    expect(html).not.toContain("Stryker");
    const notJson = new Response("plain failure", {
      headers: { "content-type": "text/plain" },
      status: 500,
    });
    const renderedPlain = await formDocumentResponse(formEndpoint, {}, notJson);
    const plainHtml = await renderedPlain.text();
    expect(plainHtml).not.toContain("<ul>");
    expect(plainHtml).not.toContain("Stryker");
  });
});

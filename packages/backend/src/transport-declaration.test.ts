import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { createMemoryRateLimitStore } from "@kamski-js/stores";
import {
  createDispatcher,
  createMemoryEndpointIdempotencyStore,
  csv,
  defineEndpoint,
  defineRequirement,
  generateOpenApi,
  multipart,
  raw,
  routeEntries,
  sse,
  type Endpoint,
} from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { parseBodyBytes } from "./endpoints/body.ts";
import { derivedAllowHeaders } from "./endpoints/cors.ts";
import { transportOf } from "./endpoints/transport-declaration.ts";

function declare(extra: Record<string, unknown>): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      invalidates: [],
      method: "POST",
      output: v.object({ ok: v.boolean() }),
      path: "/submit",
      ...extra,
    } as never,
    (async () => ({ ok: true })) as never,
  );
}

const FORM = { formResponse: { redirect: "/done" }, transport: ["fetch", "form"] };

function withResponse(formResponse: unknown): Endpoint {
  return declare({ formResponse, transport: ["fetch", "form"] });
}

describe("transport declaration", () => {
  it("defaults to fetch and carries a declared form transport", () => {
    expect(declare({}).transport).toEqual(["fetch"]);
    expect(declare({ transport: ["fetch"] }).transport).toEqual(["fetch"]);
    const form = declare(FORM);
    expect(form.transport).toEqual(["fetch", "form"]);
    expect(form.formResponse).toEqual({ redirect: "/done" });
    expect(
      declare({ formResponse: { page: "<p>done</p>" }, transport: ["form"] }).transport,
    ).toEqual(["form"]);
  });
  it("requires a form response for form acceptance", () => {
    expect(() => declare({ transport: ["fetch", "form"] })).toThrow(
      'declares the "form" transport without a formResponse',
    );
    expect(() => declare({ transport: ["form"] })).toThrow("without a formResponse");
    expect(() => declare({ formResponse: { redirect: "/done" } })).toThrow(
      'declares formResponse without the "form" transport',
    );
    expect(() => declare({ formResponse: { redirect: "/done" }, transport: ["fetch"] })).toThrow(
      'without the "form" transport',
    );
  });
  it("rejects a malformed transport list", () => {
    expect(() => declare({ method: "GET", transport: ["fetch"] })).toThrow(
      "declares transport on a safe method",
    );
    expect(() => declare({ transport: "form" })).toThrow("outside a non-empty array");
    expect(() => declare({ transport: [] })).toThrow("outside a non-empty array");
    expect(() => declare({ transport: ["native"] })).toThrow(
      'declares transport "native": known transports are "fetch" and "form"',
    );
    expect(() => declare({ transport: ["fetch", "fetch"] })).toThrow(
      'declares transport "fetch" more than once',
    );
  });
  it("rejects a malformed form response", () => {
    expect(() => withResponse("/done")).toThrow("formResponse outside an object");
    expect(() => withResponse({ redirect: "/done", status: 303 })).toThrow(
      'unknown field "status"',
    );
    expect(() => withResponse({})).toThrow("with neither page nor redirect");
    expect(() => withResponse({ page: "<p>x</p>", redirect: "/done" })).toThrow(
      "with both page and redirect",
    );
    expect(() => withResponse({ page: "" })).toThrow("outside a non-empty HTML string");
    expect(() => withResponse({ page: 3 })).toThrow("outside a non-empty HTML string");
    expect(() => withResponse({ redirect: "https://example.com/done" })).toThrow(
      "outside a same-origin path",
    );
    expect(() => withResponse({ redirect: "//example.com/done" })).toThrow(
      "outside a same-origin path",
    );
    expect(() => withResponse({ redirect: "/done/[id]" })).toThrow(
      "placeholder [id], which is not a path parameter",
    );
    expect(() => withResponse({ redirect: "/done/[id" })).toThrow("malformed placeholder");
  });

  it("accepts redirect placeholders naming path parameters", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        formResponse: { redirect: "/items/[id]/done?from=[id]" },
        input: { params: v.object({ id: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/items/[id]",
        transport: ["fetch", "form"],
      },
      () => ({ ok: true }),
    );
    expect(endpoint.formResponse).toEqual({ redirect: "/items/[id]/done?from=[id]" });
  });

  it("rejects form beside declarations a native form cannot satisfy", () => {
    expect(() => declare({ ...FORM, method: "PUT" })).toThrow(
      'declares the "form" transport on PUT',
    );
    expect(() => declare({ ...FORM, method: "DELETE" })).toThrow(
      'declares the "form" transport on DELETE',
    );
    expect(() =>
      declare({
        ...FORM,
        output: csv([{ name: "ok", value: () => "yes" }], { filename: "x.csv" }),
      }),
    ).toThrow("beside a streaming or file output");
    expect(() => declare({ ...FORM, method: "GET", output: sse({ tick: v.string() }) })).toThrow(
      "declares transport on a safe method",
    );
    expect(() =>
      declare({
        ...FORM,
        input: { body: v.object({ ok: v.boolean() }) },
        webhook: {
          contentType: "application/json",
          signatureHeader: "x-signature",
          verify: () => true,
        },
      }),
    ).toThrow("beside webhook");
    expect(() =>
      declare({
        ...FORM,
        idempotency: {
          maxStoredResponseBytes: 1024,
          principal: () => "user",
          retainCompletedMs: 1000,
          retainPendingMs: 1000,
          store: createMemoryEndpointIdempotencyStore(),
        },
      }),
    ).toThrow("beside idempotency");
    const csrf = {
      ...defineRequirement("csrf", () => ({ ok: true as const, value: true })),
      kamskiKind: "csrf",
    };
    expect(() => declare({ ...FORM, auth: { requires: [csrf] } })).toThrow(
      "beside a CSRF requirement",
    );
    expect(() =>
      declare({
        ...FORM,
        rateLimits: [
          {
            key: "ip",
            limit: 5,
            onMissingIp: "reject",
            store: createMemoryRateLimitStore(),
            windowSeconds: 60,
          },
        ],
      }),
    ).not.toThrow();
  });
});

function rawForm(): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      errors: {
        422: {
          headers: { "x-custom": "Kept on the error document." },
          schema: raw(["application/json", "text/plain"]),
        },
      },
      formResponse: { redirect: "/done" },
      input: { body: v.object({ mode: v.string() }) },
      invalidates: [],
      method: "POST",
      output: raw("application/json"),
      path: "/raw-form",
      responseHeaders: { "x-custom": "Kept on the redirect." },
      transport: ["fetch", "form"],
    },
    (input) => {
      if (input.body.mode === "ok") {
        return Response.json(
          { ok: true },
          { headers: { "set-cookie": "a=1", "x-custom": "kept" } },
        );
      }
      if (input.body.mode === "error") {
        return Response.json(
          { error: "nope" },
          { headers: { "set-cookie": "b=2", "x-custom": "kept" }, status: 422 },
        );
      }
      if (input.body.mode === "odd") {
        return Response.json({ error: 1 }, { status: 422 });
      }
      if (input.body.mode === "issues") {
        return Response.json(
          { issues: [{ message: 1 }, { message: "bad <input>" }] },
          { status: 422 },
        );
      }
      return new Response("plain failure", {
        headers: { "content-type": "text/plain" },
        status: 422,
      });
    },
  );
}

describe("form document response conversion", () => {
  const navigation = {
    accept: "text/html",
    "content-type": "application/x-www-form-urlencoded",
    "sec-fetch-mode": "navigate",
  };

  it("preserves headers and cookies and renders error bodies as HTML", async () => {
    const dispatch = createDispatcher([entryOf(rawForm())], {});
    const submit = async (mode: string): Promise<Response> =>
      dispatch(
        new Request("http://localhost/raw-form", {
          body: `mode=${mode}`,
          headers: navigation,
          method: "POST",
        }),
      );
    const ok = await submit("ok");
    expect(ok.status).toBe(303);
    expect(ok.headers.get("x-custom")).toBe("kept");
    expect(ok.headers.getSetCookie()).toEqual(["a=1"]);
    const error = await submit("error");
    expect(error.status).toBe(422);
    expect(error.headers.get("x-custom")).toBe("kept");
    expect(error.headers.getSetCookie()).toEqual(["b=2"]);
    expect(await error.text()).toContain("<li>nope</li>");
    const issues = await submit("issues");
    expect(await issues.text()).toContain("<li>bad &lt;input&gt;</li>");
    const odd = await submit("odd");
    expect(odd.status).toBe(422);
    expect(await odd.text()).not.toContain("<li>");
    const plain = await submit("plain");
    expect(plain.status).toBe(422);
    expect(plain.headers.get("content-type")).toContain("text/html");
  });

  it("fills a rest parameter placeholder in the redirect", async () => {
    const pathParams = v.object({ path: v.array(v.string()) });
    const endpoint = defineEndpoint(
      {
        auth: "public",
        formResponse: { redirect: "/done/[path]" },
        input: { params: pathParams },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/files/[...path]",
        transport: ["fetch", "form"],
      },
      () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {});
    const response = await dispatch(
      new Request("http://localhost/files/a/b%20c", {
        body: "",
        headers: navigation,
        method: "POST",
      }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/done/a/b%20c");
  });

  it("defaults a forged endpoint without transport to fetch", () => {
    expect(transportOf({})).toEqual(["fetch"]);
    expect(transportOf({ transport: ["form"] })).toEqual(["form"]);
  });
});

describe("form-only inventory and limits", () => {
  it("documents a form-only endpoint without a JSON body or fetch marker header", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        cors: { origins: ["https://partner.example"] },
        formResponse: { page: "<!doctype html><p>done</p>" },
        input: { body: v.object({ name: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/form-only",
        transport: ["form"],
      },
      () => ({ ok: true }),
    );
    const document = generateOpenApi(routeEntries([endpoint]), {
      title: "t",
      version: "1",
    }) as { paths: Record<string, Record<string, Record<string, unknown>>> };
    const operation = document.paths["/form-only"]?.post;
    expect(operation).toMatchObject({
      "x-kamski-form-response": { page: "<!doctype html><p>done</p>" },
      "x-kamski-transport": ["form"],
    });
    const requestBody = operation?.requestBody as { content: Record<string, unknown> };
    expect(Object.keys(requestBody.content).toSorted()).toEqual([
      "application/x-www-form-urlencoded",
      "multipart/form-data",
    ]);
    const responses = operation?.responses as Record<string, { description: string }>;
    expect(responses["403"]?.description).toContain("Transport not accepted");
    expect(derivedAllowHeaders(endpoint)).not.toContain("x-kamski-transport");
  });

  it("documents urlencoded beside a multipart form body", () => {
    const body = multipart(v.object({ title: v.string() }));
    const endpoint = defineEndpoint(
      {
        auth: "public",
        formResponse: { redirect: "/done" },
        input: { body },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/photo",
        transport: ["fetch", "form"],
      },
      () => ({ ok: true }),
    );
    const document = generateOpenApi(routeEntries([endpoint]), {
      title: "t",
      version: "1",
    }) as { paths: Record<string, Record<string, Record<string, unknown>>> };
    const operation = document.paths["/photo"]?.post;
    const requestBody = operation?.requestBody as { content: Record<string, unknown> };
    expect(Object.keys(requestBody.content).toSorted()).toEqual([
      "application/x-www-form-urlencoded",
      "multipart/form-data",
    ]);
  });

  it("answers an oversized native form body with an HTML 413", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        formResponse: { redirect: "/done" },
        input: { body: v.object({ name: v.string() }) },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/submit",
        transport: ["fetch", "form"],
      },
      () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(endpoint)], {}, { maxBodyBytes: 8 });
    const response = await dispatch(
      new Request("http://localhost/submit", {
        body: "name=a-very-long-value",
        headers: {
          accept: "text/html",
          "content-type": "application/x-www-form-urlencoded",
          "sec-fetch-mode": "navigate",
        },
        method: "POST",
      }),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get("content-type")).toContain("text/html");
    const outcome = await parseBodyBytes(
      v.object({ name: v.string() }),
      new TextEncoder().encode("name=a-very-long-value"),
      new Request("http://localhost/submit", {
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      }),
      { arrayKeys: new Set(), formNavigation: true, maxBodyBytes: 8 },
    );
    expect(outcome.response?.status).toBe(413);
  });
});

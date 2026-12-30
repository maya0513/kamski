import { describe, expect, it } from "vite-plus/test";
import type { NoContentOutput } from "@kamski-js/core";
import {
  isApiError,
  isDeclaredApiError,
  type ApiCallErrors,
  type ApiCallHeaders,
  type ApiCallResult,
  type ApiError,
  type ApiRouteData,
  type DeclaredApiError,
} from "./client/api-client.ts";
import { makeClient, stubFetch } from "./api-client.test-helpers.ts";

const routes: ApiRouteData[] = [
  {
    errorHeaders: {
      412: [{ name: "etag", required: true }],
      429: [{ name: "retry-after", required: true }],
    },
    errorStatuses: [412, 429],
    key: "PATCH /api/records/[id]",
    method: "PATCH",
    path: "/api/records/[id]",
    responseHeaders: [
      { name: "ETag", required: true },
      { name: "x-note", required: false },
    ],
  },
  {
    idempotency: true,
    errorHeaders: { 409: [{ name: "etag", required: false }] },
    errorStatuses: [409],
    key: "POST /api/orders",
    method: "POST",
    path: "/api/orders",
  },
  {
    key: "DELETE /api/records/[id]",
    method: "DELETE",
    noContent: true,
    path: "/api/records/[id]",
    responseHeaders: [{ name: "etag", required: true }],
  },
];

function clientFor(response: Response) {
  const { fetch } = stubFetch(response);
  return makeClient(routes, { fetch });
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string>): Response {
  return Response.json(body, { headers, status });
}

function markedResponse(status: number, body: unknown, headers: Record<string, string>): Response {
  return jsonResponse(status, body, { "x-kamski-declared-error": "1", ...headers });
}

describe("createApiClient response headers", () => {
  it("returns the body beside only the declared response headers", async () => {
    const client = clientFor(
      jsonResponse(
        200,
        { id: "record-1" },
        { etag: '"v2"', "set-cookie": "session=secret", "x-undeclared": "hidden" },
      ),
    );
    await expect(
      client.request("PATCH /api/records/[id]", { params: { id: "record-1" } }),
    ).resolves.toEqual({
      body: { id: "record-1" },
      headers: { etag: '"v2"', "x-note": undefined },
    });
  });

  it("rejects a success response missing a required declared header", async () => {
    const client = clientFor(jsonResponse(200, { id: "record-1" }, {}));
    const error: unknown = await client
      .request("PATCH /api/records/[id]", { params: { id: "record-1" } })
      .then(
        () => null,
        (error_: unknown) => error_,
      );
    expect(isApiError(error)).toBe(true);
    expect(isDeclaredApiError(error)).toBe(false);
    expect((error as ApiError).message).toContain('required header "etag"');
    expect((error as ApiError).message).toContain("exposeHeaders");
    expect((error as ApiError).body).toEqual({ id: "record-1" });
  });

  it("carries declared error headers on the DeclaredApiError", async () => {
    const client = clientFor(
      markedResponse(412, { error: "version_conflict" }, { etag: '"v3"', "x-undeclared": "x" }),
    );
    const error: unknown = await client
      .request("PATCH /api/records/[id]", { params: { id: "record-1" } })
      .then(
        () => null,
        (error_: unknown) => error_,
      );
    expect(isDeclaredApiError(error)).toBe(true);
    const declared = error as DeclaredApiError<412, unknown, { etag: string }>;
    expect(declared.headers).toEqual({ etag: '"v3"' });
    const limited = clientFor(
      markedResponse(429, { error: "rate_limited" }, { "retry-after": "7" }),
    );
    const limitedError: unknown = await limited
      .request("PATCH /api/records/[id]", { params: { id: "record-1" } })
      .then(
        () => null,
        (error_: unknown) => error_,
      );
    expect((limitedError as DeclaredApiError).headers).toEqual({ "retry-after": "7" });
  });

  it("rejects a declared error response missing a required declared header", async () => {
    const client = clientFor(markedResponse(412, { error: "version_conflict" }, {}));
    const error: unknown = await client
      .request("PATCH /api/records/[id]", { params: { id: "record-1" } })
      .then(
        () => null,
        (error_: unknown) => error_,
      );
    expect(isApiError(error)).toBe(true);
    expect(isDeclaredApiError(error)).toBe(false);
    expect((error as ApiError).message).toContain('required header "etag"');
    expect((error as ApiError).message).toContain("exposeHeaders");
  });
});

describe("createApiClient response header edges", () => {
  it("exposes the idempotency replay marker only on idempotent routes", async () => {
    const replayed = clientFor(
      jsonResponse(201, { id: "order-1" }, { "idempotency-replayed": "true" }),
    );
    await expect(replayed.request("POST /api/orders")).resolves.toEqual({
      body: { id: "order-1" },
      headers: { "idempotency-replayed": "true" },
    });
    const replayedError = clientFor(
      markedResponse(409, { error: "conflict" }, { "idempotency-replayed": "true" }),
    );
    const error: unknown = await replayedError.request("POST /api/orders").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect((error as DeclaredApiError).headers).toEqual({
      etag: undefined,
      "idempotency-replayed": "true",
    });
    const odd = clientFor(jsonResponse(201, { id: "order-1" }, { "idempotency-replayed": "yes" }));
    await expect(odd.request("POST /api/orders")).resolves.toEqual({
      body: { id: "order-1" },
      headers: {},
    });
    const plain = clientFor(
      jsonResponse(200, { id: "record-1" }, { etag: '"v2"', "idempotency-replayed": "true" }),
    );
    await expect(
      plain.request("PATCH /api/records/[id]", { params: { id: "record-1" } }),
    ).resolves.toEqual({
      body: { id: "record-1" },
      headers: { etag: '"v2"', "x-note": undefined },
    });
  });

  it("answers a no-content route with an undefined body and rejects a stray body", async () => {
    const empty = clientFor(new Response(null, { headers: { etag: '"v4"' }, status: 204 }));
    await expect(
      empty.request("DELETE /api/records/[id]", { params: { id: "record-1" } }),
    ).resolves.toEqual({
      body: undefined,
      headers: { etag: '"v4"' },
    });
    const stray = clientFor(new Response("deleted", { headers: { etag: '"v4"' }, status: 200 }));
    const error: unknown = await stray
      .request("DELETE /api/records/[id]", { params: { id: "record-1" } })
      .then(
        () => null,
        (error_: unknown) => error_,
      );
    expect(isApiError(error)).toBe(true);
    expect((error as ApiError).message).toContain("no-content declaration");
  });

  it("never exposes set-cookie even when route data declares it", async () => {
    const { fetch } = stubFetch(
      jsonResponse(200, { ok: true }, { "set-cookie": "session=secret" }),
    );
    const client = makeClient(
      [
        {
          key: "GET /api/health",
          method: "GET",
          path: "/api/health",
          responseHeaders: [{ name: "set-cookie", required: true }],
        },
      ],
      { fetch },
    );
    await expect(client.request("GET /api/health")).resolves.toEqual({
      body: { ok: true },
      headers: {},
    });
  });
});

describe("declared response header types", () => {
  it("types declared headers by requirement and lowercases their keys", () => {
    interface RecordEndpoint {
      readonly __types?: {
        errors: {
          412: {
            headers: { etag: { description: string; required: true } };
            schema: { readonly _output?: { error: "version_conflict" } };
          };
          429: {
            headers: { "retry-after": { description: string; required: true } };
            schema: { readonly _output?: { error: "rate_limited" } };
          };
        };
        idempotency: true;
        input: Record<string, never>;
        method: "PATCH";
        output: { id: string };
        responseHeaders: {
          ETag: { description: string; required: true };
          "x-note": string;
          "x-opt": { required: false };
          "x-widened": { required: boolean };
        };
      };
    }
    type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
    const headersEqual: Equal<
      ApiCallHeaders<RecordEndpoint>,
      {
        etag: string;
        "idempotency-replayed"?: "true";
        "x-note": string | undefined;
        "x-opt": string | undefined;
        "x-widened": string | undefined;
      }
    > = true;
    const resultEqual: Equal<
      ApiCallResult<RecordEndpoint>,
      { body: { id: string }; headers: ApiCallHeaders<RecordEndpoint> }
    > = true;
    const errorsEqual: Equal<
      ApiCallErrors<RecordEndpoint>,
      | DeclaredApiError<
          412,
          { error: "version_conflict" },
          { etag: string; "idempotency-replayed"?: "true" }
        >
      | DeclaredApiError<
          429,
          { error: "rate_limited" },
          { "idempotency-replayed"?: "true"; "retry-after": string }
        >
    > = true;
    expect([headersEqual, resultEqual, errorsEqual]).toEqual([true, true, true]);
    interface DeleteEndpoint {
      readonly __types?: {
        errors: Record<never, never>;
        idempotency: false;
        input: Record<never, never>;
        method: "DELETE";
        output: NoContentOutput;
        responseHeaders: { etag: { description: string; required: true } };
      };
    }
    const deleteEqual: Equal<
      ApiCallResult<DeleteEndpoint>,
      { body: undefined; headers: { etag: string } }
    > = true;
    expect(deleteEqual).toBe(true);
  });

  it("rejects forged declared errors without a headers object", () => {
    const forged = Object.assign(new Error("api request failed with status 412"), {
      body: { error: "version_conflict" },
      key: "PATCH /api/records/[id]",
      kind: "declared",
      name: "DeclaredApiError",
      status: 412,
    });
    expect(isDeclaredApiError(forged)).toBe(false);
    expect(isDeclaredApiError(Object.assign(forged, { headers: null }))).toBe(false);
    expect(isDeclaredApiError(Object.assign(forged, { headers: [] }))).toBe(false);
    expect(isDeclaredApiError(Object.assign(forged, { headers: { etag: '"v3"' } }))).toBe(true);
  });
});

describe("createApiClient declared input headers", () => {
  it("sends declared input headers, skipping absent ones", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, {}, {})),
      client = makeClient([{ key: "GET /api/health", method: "GET", path: "/api/health" }], {
        fetch,
        headers: { "x-base": "1" },
      });
    await client.request("GET /api/health", {
      headers: { "x-count": 3, "x-skip": undefined, "x-token": "abc" },
    });
    expect(calls[0]?.init.headers).toEqual({
      "x-base": "1",
      "x-count": "3",
      "x-kamski-transport": "fetch",
      "x-token": "abc",
    });
  });
});

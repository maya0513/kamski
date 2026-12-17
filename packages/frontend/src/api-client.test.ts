import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import {
  createApiClient,
  createValidationError,
  isApiError,
  isValidationError,
  type ApiCallInput,
  type ApiError,
  type ValidationError,
  type ApiCallOutput,
  type ApiFetch,
  type ApiRouteData,
} from "./client/api-client.ts";
import {
  jsonResponse,
  makeClient,
  stubFetch,
  type Captured,
  type LooseClient,
} from "./api-client.test-helpers.ts";

const routes: ApiRouteData[] = [
  { key: "GET /api/health", method: "GET", path: "/api/health" },
  { key: "GET /api/users/[id]", method: "GET", path: "/api/users/[id]" },
  { key: "GET /api/files/[...path]", method: "GET", path: "/api/files/[...path]" },
  { key: "POST /api/echo", method: "POST", path: "/api/echo" },
];

describe("createApiClient", () => {
  it("calls a parameterless endpoint and returns the parsed JSON", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, { status: "ok" })),
      client = makeClient(routes, { fetch });
    await expect(client.request("GET /api/health")).resolves.toEqual({ status: "ok" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/health");
    expect(calls[0]?.init.method).toBe("GET");
    expect(calls[0]?.init.body).toBeUndefined();
  });

  it("substitutes params, encodes them, and serializes the query", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, {})),
      client = makeClient(routes, { baseUrl: "http://api.example", fetch });
    await client.request("GET /api/users/[id]", {
      params: { id: "a/b" },
      query: { n: 2, q: "x y", skip: undefined },
    });
    expect(calls[0]?.url).toBe("http://api.example/api/users/a%2Fb?n=2&q=x+y");
  });

  it("expands a rest param keeping its slashes, and drops it when empty", async () => {
    const urls: string[] = [];
    const fetch: ApiFetch = async (url) => {
      urls.push(url);
      await Promise.resolve();
      return jsonResponse(200, {});
    };
    const client = makeClient(routes, { fetch });
    await client.request("GET /api/files/[...path]", { params: { path: "a/b c" } });
    expect(urls[0]).toBe("/api/files/a/b%20c");
    await client.request("GET /api/files/[...path]", { params: { path: "" } });
    expect(urls[1]).toBe("/api/files");
    await expect(client.request("GET /api/files/[...path]", { params: {} })).rejects.toThrow(
      'missing param "path"',
    );
  });

  it("serializes array query values as repeated keys", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, {})),
      client = makeClient(routes, { fetch });
    await client.request("GET /api/health", {
      query: { empty: [], n: [1, 2], tag: ["a", undefined, "b"] },
    });
    expect(calls[0]?.url).toBe("/api/health?n=1&n=2&tag=a&tag=b");
    const second = stubFetch(jsonResponse(200, {})),
      secondClient = makeClient(routes, { fetch: second.fetch });
    await secondClient.request("GET /api/health", { query: { empty: [], skip: undefined } });
    expect(second.calls[0]?.url).toBe("/api/health");
  });

  it("sends a JSON body with the declared headers", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, { echo: "hi" })),
      client = makeClient(routes, { fetch, headers: { authorization: "Bearer token" } });
    await expect(client.request("POST /api/echo", { body: { text: "hi" } })).resolves.toEqual({
      echo: "hi",
    });
    expect(calls[0]?.init.body).toBe(JSON.stringify({ text: "hi" }));
    expect(calls[0]?.init.headers).toEqual({
      authorization: "Bearer token",
      "content-type": "application/json",
    });
  });

  it("rejects an unknown key and a missing param before fetching", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, {})),
      client = makeClient(routes, { fetch });
    await expect(client.request("GET /nope")).rejects.toThrow("unknown endpoint key");
    await expect(client.request("GET /api/users/[id]", { params: {} })).rejects.toThrow(
      'missing param "id"',
    );
    expect(calls).toHaveLength(0);
  });

  it("throws a ValidationError carrying the issues for a validation failure", async () => {
    const failure = {
        error: "validation_failed",
        issues: [{ code: "too_short", message: "text は1文字以上", path: ["body", "text"] }],
      },
      { fetch } = stubFetch(jsonResponse(400, failure)),
      client = makeClient(routes, { fetch });
    const error: unknown = await client.request("POST /api/echo", { body: { text: "" } }).then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(isValidationError(error)).toBe(true);
    expect(isApiError(error)).toBe(true);
    const validation = error as ValidationError;
    expect(validation.status).toBe(400);
    expect(validation.name).toBe("ValidationError");
    expect(validation.message).toBe(
      "api request failed with status 400: body.text: text は1文字以上",
    );
    expect(validation.issues).toEqual(failure.issues);
    expect(validation.body).toEqual(failure);
  });

  it("throws a plain ApiError for other failure responses", async () => {
    const { fetch } = stubFetch(jsonResponse(400, { error: "bad_request" })),
      client = makeClient(routes, { fetch });
    const error: unknown = await client.request("GET /api/health").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(isApiError(error)).toBe(true);
    expect(isValidationError(error)).toBe(false);
    expect((error as ApiError).body).toEqual({ error: "bad_request" });

    const textStub = stubFetch(new Response("boom", { status: 500 })),
      textClient = makeClient(routes, { fetch: textStub.fetch });
    const textError: unknown = await textClient.request("GET /api/health").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(isApiError(textError)).toBe(true);
    expect((textError as ApiError).status).toBe(500);
    expect((textError as ApiError).name).toBe("ApiError");
    expect((textError as ApiError).body).toBe("boom");
  });

  it("returns undefined for an empty success body and text for a non-JSON body", async () => {
    const empty = stubFetch(new Response(null, { status: 204 })),
      client = makeClient(routes, { fetch: empty.fetch });
    await expect(client.request("GET /api/health")).resolves.toBeUndefined();
    const text = stubFetch(new Response("plain", { status: 200 })),
      textClient = makeClient(routes, { fetch: text.fetch });
    await expect(textClient.request("GET /api/health")).resolves.toBe("plain");
  });

  it("uses globalThis.fetch when no fetch is injected", async () => {
    const spy = vi.fn(async () => {
      await Promise.resolve();
      return jsonResponse(200, { ok: true });
    });
    vi.stubGlobal("fetch", spy);
    try {
      const client = makeClient(routes);
      await expect(client.request("GET /api/health")).resolves.toEqual({ ok: true });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("createApiClient edge cases", () => {
  it("rejects duplicate endpoint keys at construction", () => {
    expect(() =>
      createApiClient([
        { key: "GET /api/health", method: "GET", path: "/api/health" },
        { key: "GET /api/health", method: "GET", path: "/api/health" },
      ]),
    ).toThrow('duplicate endpoint key "GET /api/health": endpoint keys are unique');
  });

  it("summarizes validation issues in the ValidationError message", () => {
    const empty = createValidationError([], { error: "validation_failed", issues: [] });
    expect(empty.message).toBe("api request failed with status 400");
    const summarized = createValidationError(
      [
        { code: "invalid_json", message: "本文が壊れています", path: [] },
        { code: "too_small", message: "短すぎます", path: ["body", "items", 2, "name"] },
      ],
      { error: "validation_failed", issues: [] },
    );
    expect(summarized.message).toBe(
      "api request failed with status 400: 本文が壊れています; body.items.2.name: 短すぎます",
    );
    expect(empty.kind).toBe("validation");
  });

  it("serializes boolean and bigint values and rejects non-scalar values", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, {})),
      client = makeClient(routes, { fetch });
    await client.request("GET /api/users/[id]", {
      params: { id: 10n },
      query: { flag: true },
    });
    expect(calls[0]?.url).toBe("/api/users/10?flag=true");
    await expect(
      client.request("GET /api/users/[id]", { params: { id: { nested: true } } }),
    ).rejects.toThrow(TypeError);
    await expect(
      client.request("GET /api/users/[id]", {
        params: { id: "1" },
        query: { bad: [{ nested: true }] },
      }),
    ).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(1);
  });

  it("throws a plain ApiError when a 400 body is not a validation failure object", async () => {
    const textStub = stubFetch(new Response("bad", { status: 400 })),
      textClient = makeClient(routes, { fetch: textStub.fetch });
    const textError: unknown = await textClient.request("GET /api/health").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(isApiError(textError)).toBe(true);
    expect(isValidationError(textError)).toBe(false);
    expect((textError as ApiError).body).toBe("bad");

    const nullStub = stubFetch(jsonResponse(400, null)),
      nullClient = makeClient(routes, { fetch: nullStub.fetch });
    const nullError: unknown = await nullClient.request("GET /api/health").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(isApiError(nullError)).toBe(true);
    expect(isValidationError(nullError)).toBe(false);
    expect((nullError as ApiError).body).toBeNull();
  });
});

function literalClient(): { client: LooseClient; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetch: ApiFetch = async (url, init) => {
    calls.push({ init, url });
    await Promise.resolve();
    return jsonResponse(200, {});
  };
  const client = createApiClient(
    [
      { key: "GET /x/[id", method: "GET", path: "/x/[id" },
      { key: "GET /x/id]", method: "GET", path: "/x/id]" },
      { key: "GET /x/[...path", method: "GET", path: "/x/[...path" },
    ],
    { fetch },
  ) as unknown as LooseClient;
  return { calls, client };
}

describe("createApiClient literal segments and error shapes", () => {
  it("treats bracket-like segments that are not full params as literals", async () => {
    const { client, calls } = literalClient();
    await client.request("GET /x/[id", { params: {} });
    expect(calls[0]?.url).toBe("/x/[id");
    await client.request("GET /x/id]", { params: {} });
    expect(calls[1]?.url).toBe("/x/id]");
    await client.request("GET /x/[...path", { params: { path: "a" } });
    expect(calls[2]?.url).toBe("/x/[...path");
  });

  it("names the failing position in scalar conversion errors", async () => {
    const { fetch } = stubFetch(jsonResponse(200, {})),
      client = makeClient(routes, { fetch });
    await expect(
      client.request("GET /api/users/[id]", { params: { id: { nested: true } } }),
    ).rejects.toThrow('param "id" must be a string, number, boolean, or bigint');
    await expect(
      client.request("GET /api/files/[...path]", { params: { path: { nested: true } } }),
    ).rejects.toThrow('param "path" must be a string, number, boolean, or bigint');
    await expect(
      client.request("GET /api/health", { query: { bad: { nested: true } } }),
    ).rejects.toThrow('query "bad" must be a string, number, boolean, or bigint');
    await expect(
      client.request("GET /api/health", { query: { bad: [{ nested: true }] } }),
    ).rejects.toThrow('query "bad" must be a string, number, boolean, or bigint');
  });

  it("requires both the error marker and an issues array for a ValidationError", async () => {
    const noIssues = stubFetch(jsonResponse(400, { error: "validation_failed", issues: "nope" })),
      noIssuesClient = makeClient(routes, { fetch: noIssues.fetch });
    const first: unknown = await noIssuesClient.request("GET /api/health").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(isApiError(first)).toBe(true);
    expect(isValidationError(first)).toBe(false);

    const otherError = stubFetch(jsonResponse(400, { error: "other", issues: [] })),
      otherClient = makeClient(routes, { fetch: otherError.fetch });
    const second: unknown = await otherClient.request("GET /api/health").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(isApiError(second)).toBe(true);
    expect(isValidationError(second)).toBe(false);

    const wrongStatus = stubFetch(
        jsonResponse(422, {
          error: "validation_failed",
          issues: [{ code: "x", message: "m", path: [] }],
        }),
      ),
      wrongStatusClient = makeClient(routes, { fetch: wrongStatus.fetch });
    const third: unknown = await wrongStatusClient.request("GET /api/health").then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(isApiError(third)).toBe(true);
    expect(isValidationError(third)).toBe(false);
    expect((third as ApiError).status).toBe(422);
  });

  it("sends no content-type header when the request has no body", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, {})),
      client = makeClient(routes, { fetch });
    await client.request("GET /api/health");
    expect(calls[0]?.init.headers).toEqual({});
  });
});

describe("api client types", () => {
  interface FakeSchema<T, I = T> {
    readonly _output?: T;
    readonly _input?: I;
  }
  interface FakeEndpoint<S, O> {
    readonly __types?: { input: S; output: O };
  }

  it("derives call input and output from the declaration shape", () => {
    type Echo = FakeEndpoint<{ body: FakeSchema<{ text: string }> }, { echo: string }>;
    expectTypeOf<ApiCallInput<Echo>>().toExtend<{ body: { text: string } }>();
    expectTypeOf<{ body: { text: string } }>().toExtend<ApiCallInput<Echo>>();
    expectTypeOf<ApiCallOutput<Echo>>().toEqualTypeOf<{ echo: string }>();
  });

  it("unwraps a multipart body declaration to the inner schema's fields", () => {
    interface FakeMultipart<S> {
      readonly kamskiMultipart: true;
      readonly schema: S;
    }
    type Upload = FakeEndpoint<
      { body: FakeMultipart<FakeSchema<{ photo: File; title: string }>> },
      { id: string }
    >;
    expectTypeOf<ApiCallInput<Upload>>().toEqualTypeOf<{
      body: { photo: File; title: string };
    }>();
    expectTypeOf<ApiCallOutput<Upload>>().toEqualTypeOf<{ id: string }>();
  });

  it("uses the input side of a coercing schema and drops undeclared positions", () => {
    type Count = FakeEndpoint<{ query: FakeSchema<number, string> }, { ok: boolean }>;
    expectTypeOf<ApiCallInput<Count>>().toEqualTypeOf<{ query: string }>();
    type Health = FakeEndpoint<
      { params?: FakeSchema<unknown>; query?: FakeSchema<unknown>; body?: FakeSchema<unknown> },
      { ok: boolean }
    >;
    expectTypeOf<keyof ApiCallInput<Health>>().toEqualTypeOf<never>();
    expectTypeOf<ApiCallOutput<Health>>().toEqualTypeOf<{ ok: boolean }>();
    expectTypeOf<ApiCallOutput<{ unrelated: true }>>().toEqualTypeOf<unknown>();
    type Resume = FakeEndpoint<
      { headers: FakeSchema<{ "last-event-id"?: string }>; query: FakeSchema<{ since?: string }> },
      { ok: boolean }
    >;
    expectTypeOf<ApiCallInput<Resume>>().toExtend<{
      headers?: { "last-event-id"?: string };
      query?: { since?: string };
    }>();
    expectTypeOf<Record<string, never>>().toExtend<ApiCallInput<Resume>>();
  });
});

describe("createApiClient declared headers", () => {
  it("sends declared input headers, skipping absent ones", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, {})),
      client = makeClient(routes, { fetch, headers: { "x-base": "1" } });
    await client.request("GET /api/health", {
      headers: { "x-count": 3, "x-skip": undefined, "x-token": "abc" },
    });
    expect(calls[0]?.init.headers).toEqual({
      "x-base": "1",
      "x-count": "3",
      "x-token": "abc",
    });
  });
});

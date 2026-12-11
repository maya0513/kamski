import { describe, expect, it } from "vite-plus/test";
import {
  clearCsrfToken,
  createApiClient,
  isValidationFailure,
  readCsrfToken,
  type ApiFetch,
  type ApiRequestInput,
  type ApiRouteData,
} from "../src/client/api-client.ts";

const routes: ApiRouteData[] = [
  { key: "POST /api/echo", method: "POST", path: "/api/echo" },
  { key: "POST /api/upload", method: "POST", multipart: true, path: "/api/upload" },
];

interface Captured {
  url: string;
  init: RequestInit;
}

function stubFetch(response: Response): { fetch: ApiFetch; calls: Captured[] } {
  const calls: Captured[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ init, url });
      await Promise.resolve();
      return response;
    },
  };
}

function jsonResponse(status: number, value: unknown): Response {
  return Response.json(value, { status });
}

interface LooseClient {
  request(key: string, input?: ApiRequestInput): Promise<unknown>;
}

function makeClient(options?: {
  fetch?: ApiFetch;
  baseUrl?: string;
  headers?: Record<string, string>;
}): LooseClient {
  const client: unknown = createApiClient(routes, options);
  return client as LooseClient;
}

describe("multipart requests", () => {
  it("sends the body as FormData built from the declared fields", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, { id: "a1" })),
      client = makeClient({ fetch }),
      photo = new File(["png-bytes"], "fossil.png", { type: "image/png" });
    await expect(
      client.request("POST /api/upload", {
        body: {
          count: 2,
          note: undefined,
          ok: true,
          photo,
          ratio: 1n,
          tags: ["bone", undefined, "tooth"],
          title: "A fossil",
        },
      }),
    ).resolves.toEqual({ id: "a1" });
    expect(calls).toHaveLength(1);
    const init = calls[0]?.init;
    expect(init?.headers).not.toHaveProperty("content-type");
    const data = init?.body as FormData;
    expect(data).toBeInstanceOf(FormData);
    expect(data.get("title")).toBe("A fossil");
    expect(data.get("count")).toBe("2");
    expect(data.get("ok")).toBe("true");
    expect(data.get("ratio")).toBe("1");
    expect(data.get("note")).toBeNull();
    expect(data.getAll("tags")).toEqual(["bone", "tooth"]);
    const sent = data.get("photo") as File;
    expect(sent).toBeInstanceOf(File);
    expect(sent.name).toBe("fossil.png");
    expect(sent.size).toBe(9);
  });

  it("rejects a multipart body that is not a field object", async () => {
    const { fetch } = stubFetch(jsonResponse(200, {})),
      client = makeClient({ fetch });
    await expect(client.request("POST /api/upload", { body: "raw-text" })).rejects.toThrow(
      "a multipart request body must be an object of fields",
    );
    await expect(client.request("POST /api/upload", { body: ["x"] })).rejects.toThrow(
      "a multipart request body must be an object of fields",
    );
  });

  it("rejects field values that are neither scalars nor files", async () => {
    const { fetch } = stubFetch(jsonResponse(200, {})),
      client = makeClient({ fetch });
    await expect(
      client.request("POST /api/upload", { body: { meta: { nested: true } } }),
    ).rejects.toThrow('body field "meta" must be a string, number, boolean, bigint, or file');
    await expect(client.request("POST /api/upload", { body: { meta: null } })).rejects.toThrow(
      'body field "meta" must be a string, number, boolean, bigint, or file',
    );
  });
});

describe("isValidationFailure", () => {
  it("recognizes the validation failure body shape", () => {
    expect(isValidationFailure({ error: "validation_failed", issues: [] })).toBe(true);
    expect(
      isValidationFailure({
        error: "validation_failed",
        issues: [{ code: "bad", message: "bad", path: ["body", 0] }],
      }),
    ).toBe(true);
  });

  it("rejects other shapes", () => {
    expect(isValidationFailure(null)).toBe(false);
    expect(isValidationFailure("validation_failed")).toBe(false);
    expect(isValidationFailure({ error: "not_found", issues: [] })).toBe(false);
    expect(isValidationFailure({ error: "validation_failed", issues: "none" })).toBe(false);
    expect(isValidationFailure({ issues: [] })).toBe(false);
    const malformedIssues: unknown[] = [
      null,
      "bad",
      { code: "bad", message: "bad", path: "body" },
      { code: "bad", message: "bad", path: [true] },
      { code: 1, message: "bad", path: [] },
      { code: "bad", message: 1, path: [] },
      { message: "bad", path: [] },
    ];
    for (const issue of malformedIssues) {
      expect(isValidationFailure({ error: "validation_failed", issues: [issue] })).toBe(false);
    }
  });
});

describe("CSRF handling without a document", () => {
  it("readCsrfToken returns null when no document exists", () => {
    expect(readCsrfToken()).toBeNull();
    expect(readCsrfToken("app_csrf")).toBeNull();
  });

  it("clearCsrfToken does nothing when no document exists", () => {
    expect(() => {
      clearCsrfToken();
      clearCsrfToken("app_csrf");
    }).not.toThrow();
  });

  it("sends no CSRF header when no token can be read", async () => {
    const { fetch, calls } = stubFetch(jsonResponse(200, {})),
      client = makeClient({ fetch });
    await client.request("POST /api/echo", { body: { text: "hi" } });
    expect(calls[0]?.init.headers).not.toHaveProperty("x-csrf-token");
  });
});

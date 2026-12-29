import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { multipart, raw } from "./index.ts";
import {
  accessDescription,
  declaredResponseParts,
  headerParametersOf,
  responsesFromParts,
  statusDescription,
} from "./build/openapi-access.ts";
import { mediaEssence, parseBodyBytes, readBodyBytes, readBodyValue } from "./endpoints/body.ts";

const schema = v.object({ ok: v.boolean() });
const requirement = (extra: Record<string, unknown>): never =>
  ({ name: "req", resolve: () => ({ ok: true, value: true }), ...extra }) as never;

const fakeRequest = (bytes: Uint8Array): Request =>
  ({
    arrayBuffer: async () => bytes.buffer,
    body: null,
    headers: new Headers(),
  }) as never;
const fileSchema = v.file({ maxSize: 100, types: ["text/plain"] });

describe("openapi access parts", () => {
  it("keeps distinct array schemas and drops identical ones", () => {
    const parts = new Map([
      [
        200,
        [
          { contentType: "application/json", description: "OK", schema: { enum: [1, 23] } },
          { contentType: "application/json", description: "OK", schema: { enum: [12, 3] } },
          { contentType: "application/json", description: "OK", schema: { enum: [1, 23] } },
          {
            contentType: "application/json",
            description: "OK",
            schema: { enum: { "0": 1, "1": 23 } },
          },
        ],
      ],
    ]);
    const responses = responsesFromParts(parts);
    expect(responses["200"]?.content).toEqual({
      "application/json": {
        schema: { anyOf: [{ enum: [1, 23] }, { enum: [12, 3] }, { enum: { "0": 1, "1": 23 } }] },
      },
    });
    const bare = responsesFromParts(new Map([[204, [{ description: "No content" }]]]));
    expect(bare["204"]).toEqual({ description: "No content" });
    expect(bare["204"]).not.toHaveProperty("content");
    const enumParts = [
      { contentType: "application/json", description: "OK", schema: { enum: [undefined] } },
      { contentType: "application/json", description: "OK", schema: { enum: [] } },
    ];
    const undefinedEnum = responsesFromParts(new Map([[200, enumParts]]));
    expect(undefinedEnum["200"]?.content).toEqual({
      "application/json": { schema: { anyOf: [{ enum: [undefined] }, { enum: [] }] } },
    });
    expect([203, 207, 208, 226].map((status) => statusDescription(status))).toEqual([
      "Non-authoritative information",
      "Multi-status",
      "Already reported",
      "IM used",
    ]);
  });

  it("carries declared headers only when declared", () => {
    const parts = declaredResponseParts({
      context: "endpoint GET /x",
      responses: {
        400: { headers: { "x-a": { description: "A", required: true } }, schema },
        401: schema,
        402: { headers: { "x-b": { required: false } }, schema: raw(["text/plain"]) },
        403: raw(["text/html"]),
      },
      subject: "error",
    });
    expect(parts.get(400)?.[0]).toEqual({
      contentType: "application/json",
      description: "Bad request",
      headers: { "x-a": { description: "A", required: true, schema: { type: "string" } } },
      schema: {
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        type: "object",
      },
    });
    expect(parts.get(401)?.[0]).not.toHaveProperty("headers");
    expect(parts.get(402)?.[0]?.headers).toEqual({
      "x-b": { required: false, schema: { type: "string" } },
    });
    expect(parts.get(403)?.[0]).not.toHaveProperty("headers");
    expect(parts.get(403)?.[0]?.contentType).toBe("text/html");
  });

  it("describes session and csrf access exactly", () => {
    const session = accessDescription(
      [requirement({ kamskiCookieName: "app_session", kamskiKind: "session" })],
      "endpoint GET /x",
    );
    expect(session.sessionCookies).toEqual(["app_session"]);
    expect(responsesFromParts(session.parts)).toEqual({
      "401": {
        content: {
          "application/json": {
            schema: {
              properties: { error: { const: "unauthorized" } },
              required: ["error"],
              type: "object",
            },
          },
        },
        description: "Unauthorized",
      },
    });
    const csrf = accessDescription(
      [
        requirement({ kamskiHeaderName: "x-csrf-token", kamskiKind: "csrf" }),
        requirement({ kamskiHeaderName: "x-other-token", kamskiKind: "csrf" }),
      ],
      "endpoint GET /x",
    );
    expect(csrf.csrfHeaders).toEqual(["x-csrf-token", "x-other-token"]);
    expect(csrf.sessionCookies).toEqual([]);
    expect(responsesFromParts(csrf.parts)).toEqual({
      "403": {
        content: {
          "application/json": {
            schema: {
              properties: { error: { const: "csrf_failed" } },
              required: ["error"],
              type: "object",
            },
          },
        },
        description: "CSRF verification failed",
      },
    });
    const custom = accessDescription(
      [requirement({ kamskiCookieName: "app_session", kamskiHeaderName: "x-csrf-token" })],
      "endpoint GET /x",
    );
    expect(custom.sessionCookies).toEqual([]);
    expect(custom.csrfHeaders).toEqual([]);
    expect(custom.parts.size).toBe(0);
  });
});

describe("openapi header parameters", () => {
  it("merges requirement openapi responses and header parameters", () => {
    const access = accessDescription(
      [
        requirement({
          openapi: {
            headerParameter: { name: "x-key", required: false },
            responses: { 429: schema },
          },
        }),
      ],
      "endpoint GET /x",
    );
    expect(access.headerParameters).toEqual([{ name: "x-key", required: false }]);
    expect(access.headerParameters[0]).not.toHaveProperty("description");
    expect([...access.parts.keys()]).toEqual([429]);
    const merged = headerParametersOf({ ...access, csrfHeaders: ["x-csrf-token"] }, [
      { in: "query", name: "x-key", required: false, schema: { type: "string" } },
      {
        description: "declared",
        in: "header",
        name: "X-Key",
        required: true,
        schema: { type: "string" },
      },
    ]);
    expect(merged).toEqual([
      { in: "query", name: "x-key", required: false, schema: { type: "string" } },
      {
        description: "declared",
        in: "header",
        name: "X-Key",
        required: true,
        schema: { type: "string" },
      },
      { in: "header", name: "x-csrf-token", required: true, schema: { type: "string" } },
    ]);
    expect(merged[2]).not.toHaveProperty("description");
    const described = headerParametersOf(
      {
        ...access,
        csrfHeaders: [],
        headerParameters: [{ description: "from requirement", name: "x-key", required: false }],
      },
      [{ in: "header", name: "x-key", required: true, schema: { type: "string" } }],
    );
    expect(described[0]?.description).toBe("from requirement");
    expect(described[0]?.required).toBe(true);
    const kept = headerParametersOf(
      {
        ...access,
        csrfHeaders: [],
        headerParameters: [{ description: "from requirement", name: "x-key", required: true }],
      },
      [
        { in: "query", name: "x-key", required: false, schema: { type: "string" } },
        {
          description: "declared",
          in: "header",
          name: "x-key",
          required: false,
          schema: { type: "string" },
        },
      ],
    );
    expect(kept[0]?.required).toBe(false);
    expect(kept[1]?.required).toBe(true);
    expect(kept[1]?.description).toBe("declared");
    const csrf = headerParametersOf({ ...access, csrfHeaders: ["x-csrf-token"] }, [
      { in: "header", name: "x-csrf-token", required: false, schema: { type: "string" } },
    ]);
    expect(csrf[0]?.required).toBe(true);
    expect(csrf[0]).not.toHaveProperty("description");
  });
});

describe("body reading", () => {
  it("reads the media essence of a missing content type", () => {
    expect(mediaEssence(null)).toBe("");
    expect(mediaEssence(" Application/JSON ; charset=utf-8")).toBe("application/json");
  });

  it("answers payload_too_large from the arrayBuffer path at the boundary", async () => {
    const exact = await readBodyBytes(fakeRequest(new Uint8Array([1, 2, 3])), 3);
    expect(exact).toEqual({
      bytes: new Uint8Array([1, 2, 3]),
    });
    const refused = await readBodyBytes(fakeRequest(new Uint8Array([1, 2, 3, 4])), 3);
    const { response } = refused as { response: Response };
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
    await expect(
      readBodyBytes({ body: null, headers: new Headers() } as never, 3),
    ).resolves.toEqual({ bytes: new Uint8Array(0) });
    await expect(
      readBodyBytes(
        {
          arrayBuffer: async () => {
            throw new Error("gone");
          },
          body: null,
          headers: new Headers(),
        } as never,
        3,
      ),
    ).resolves.toEqual({ bytes: new Uint8Array(0) });
  });

  it("answers payload_too_large from the stream path and drains a declared length", async () => {
    const streamed = new Request("http://x/", {
      body: new Uint8Array([1, 2, 3, 4]),
      headers: { "content-type": "application/octet-stream" },
      method: "POST",
    });
    const refused = await readBodyBytes(streamed, 3);
    const { response } = refused as { response: Response };
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
    let cancelled = false;
    const slow = new ReadableStream<Uint8Array>({
      cancel(): void {
        cancelled = true;
      },
      pull(controller): void {
        if (cancelled) {
          return;
        }
        setTimeout(() => {
          if (cancelled) {
            return;
          }
          controller.enqueue(new Uint8Array([1, 2, 3, 4]));
        }, 30);
      },
    });
    const declared = new Request("http://x/", {
      body: slow,
      duplex: "half",
      headers: { "content-length": "100", "content-type": "application/octet-stream" },
      method: "POST",
    } as never);
    const drained = await readBodyBytes(declared, 3);
    expect((drained as { response: Response }).response.status).toBe(413);
    expect(cancelled).toBe(true);
    const broken = new Request("http://x/", {
      body: new ReadableStream<Uint8Array>({
        pull(controller): void {
          controller.error(new Error("stream broke"));
        },
      }),
      duplex: "half",
      headers: { "content-type": "application/octet-stream" },
      method: "POST",
    } as never);
    const failed = await readBodyBytes(broken, 3);
    expect((failed as { response: Response }).response.status).toBe(413);
    await expect((failed as { response: Response }).response.json()).resolves.toEqual({
      error: "payload_too_large",
    });
    const spaced = await readBodyBytes(
      {
        arrayBuffer: async () => new Uint8Array([1]).buffer,
        body: null,
        headers: { get: () => " 100 " },
      } as never,
      3,
    );
    expect((spaced as { response: Response }).response.status).toBe(413);
    const oversized = new Request("http://x/", {
      body: new Uint8Array([1, 2, 3, 4]),
      method: "POST",
    });
    await expect(
      readBodyValue(undefined, oversized, { arrayKeys: new Set(), maxBodyBytes: 3 }),
    ).resolves.toEqual({ issues: [], response: null, value: undefined });
  });
});

describe("body parsing", () => {
  it("omits only the unnamed empty multipart file", async () => {
    const body = multipart(
      v.object({
        files: v.array(fileSchema),
        kept: fileSchema,
        name: v.string(),
        named: fileSchema,
        upload: v.optional(fileSchema),
      }),
    );
    const form = new FormData();
    form.append("files", new File([], "", { type: "text/plain" }));
    form.append("kept", new File(["hi"], "", { type: "text/plain" }));
    form.append("name", "n");
    form.append("named", new File([], "a.txt", { type: "text/plain" }));
    form.append("upload", new File([], "", { type: "text/plain" }));
    const request = new Request("http://x/", {
      headers: { "content-type": "multipart/form-data; boundary=x" },
      method: "POST",
    });
    Object.defineProperty(request, "formData", { value: async () => form });
    const outcome = await parseBodyBytes(body as never, new Uint8Array(), request, {
      arrayKeys: new Set(["files"]),
      maxBodyBytes: 100_000,
    });
    expect(outcome.response).toBeNull();
    expect(outcome.issues).toEqual([]);
    const value = outcome.value as Record<string, unknown>;
    expect(value.name).toBe("n");
    expect(value.upload).toBeUndefined();
    expect((value.files as File[]).map((file) => file.name)).toEqual([""]);
    expect((value.kept as File).size).toBe(2);
    expect((value.named as File).name).toBe("a.txt");
  });

  it("answers unsupported_media_type and ignores an undeclared body", async () => {
    const refused = await parseBodyBytes(
      schema as never,
      new TextEncoder().encode("{}"),
      new Request("http://x/", { headers: { "content-type": "text/plain" }, method: "POST" }),
      { arrayKeys: new Set(), maxBodyBytes: 100 },
    );
    expect(refused.response?.status).toBe(415);
    await expect(refused.response?.json()).resolves.toEqual({
      error: "unsupported_media_type",
    });
    await expect(
      parseBodyBytes(
        undefined,
        new TextEncoder().encode("{}"),
        new Request("http://x/", { headers: { "content-type": "text/plain" }, method: "POST" }),
        { arrayKeys: new Set(), maxBodyBytes: 100 },
      ),
    ).resolves.toEqual({ issues: [], response: null, value: undefined });
  });

  it("parses multipart bytes instead of the request form", async () => {
    const body = multipart(v.object({ name: v.string() }));
    const form = new FormData();
    form.append("name", "from-request");
    const request = new Request("http://x/", { body: form, method: "POST" });
    const outcome = await parseBodyBytes(
      body as never,
      new TextEncoder().encode("not form data"),
      request,
      { arrayKeys: new Set(), maxBodyBytes: 100_000 },
    );
    expect(outcome.value).toBeUndefined();
    expect(outcome.issues.map((issue) => issue.code)).toEqual(["invalid_form_data"]);
  });
});

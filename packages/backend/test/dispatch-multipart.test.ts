import { describe, expect, it } from "vite-plus/test";

import {
  createDispatcher,
  DEFAULT_MAX_BODY_BYTES,
  dispatchRequest,
  endpoint,
  isMultipartBody,
  multipart,
  route,
  v,
  type Endpoint,
  type RouteEntry,
} from "../src/index.ts";

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}

const uploadBody = multipart(
  v.object({
    file: v.file({ maxSize: 100, types: ["text/plain"] }),
    title: v.string(),
  }),
);

const upload = endpoint(
  {
    auth: "public",
    input: { body: uploadBody },
    method: "POST",
    output: v.object({
      content: v.string(),
      name: v.string(),
      size: v.number(),
      title: v.string(),
      type: v.string(),
    }),
    path: "/upload",
  },
  async (input) => ({
    content: await input.body.file.text(),
    name: input.body.file.name,
    size: input.body.file.size,
    title: input.body.title,
    type: input.body.file.type,
  }),
);

const echo = endpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string() }) },
    method: "POST",
    output: v.object({ text: v.string() }),
    path: "/echo",
  },
  (input) => ({ text: input.body.text }),
);

const noBody = endpoint(
  { auth: "public", method: "POST", output: v.object({ ok: v.boolean() }), path: "/nobody" },
  () => ({ ok: true }),
);

const routes = [entryOf(upload), entryOf(echo), entryOf(noBody)];

function textFile(content: string, name = "a.txt", type = "text/plain"): File {
  return new File([content], name, { type });
}

function formRequest(entries: readonly (readonly [string, string | File])[]): Request {
  const form = new FormData();
  for (const [name, value] of entries) {
    form.append(name, value);
  }
  return new Request("http://localhost/upload", { body: form, method: "POST" });
}

/** Content-Length を付けずに本文を流すリクエスト（実量判定の検証用）。 */
function streamRequest(
  url: string,
  body: string,
  options: { contentType: string; headers?: Record<string, string> },
): Request {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  });
  return new Request(url, {
    body: stream,
    duplex: "half",
    headers: { "content-type": options.contentType, ...options.headers },
    method: "POST",
  } as RequestInit);
}

function multipartPayload(fileContent: string): string {
  const boundary = "----kamski-test";
  return [
    `--${boundary}`,
    'Content-Disposition: form-data; name="title"',
    "",
    "hello",
    `--${boundary}`,
    'Content-Disposition: form-data; name="file"; filename="a.txt"',
    "Content-Type: text/plain",
    "",
    fileContent,
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

describe("multipart endpoints", () => {
  it("hands fields and a typed file value to the handler", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      formRequest([
        ["title", "Report"],
        ["file", textFile("hello file")],
      ]),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      content: "hello file",
      name: "a.txt",
      size: 10,
      title: "Report",
      type: "text/plain",
    });
  });

  it("works through dispatchRequest as well", async () => {
    const request = formRequest([
      ["title", "T"],
      ["file", textFile("x")],
    ]);
    const response = await dispatchRequest(routes, request, { ctx: null });
    expect(response?.status).toBe(200);
  });

  it("keeps the first value for repeated field names", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      formRequest([
        ["title", "first"],
        ["title", "second"],
        ["file", textFile("x")],
      ]),
    );
    const body = (await response.json()) as { title: string };
    expect(body.title).toBe("first");
  });

  it("rejects an oversized file as a validation failure", async () => {
    const dispatch = createDispatcher(routes, null);
    const bigFile = textFile("x".repeat(101));
    const response = await dispatch(
      formRequest([
        ["title", "T"],
        ["file", bigFile],
      ]),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      error: string;
      issues: { code: string; path: (string | number)[] }[];
    };
    expect(body.error).toBe("validation_failed");
    expect(body.issues[0]).toMatchObject({ code: "file_too_large", path: ["body", "file"] });
  });

  it("rejects a file of a disallowed type", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      formRequest([
        ["title", "T"],
        ["file", textFile("x", "a.png", "image/png")],
      ]),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { code: string }[] };
    expect(body.issues[0]?.code).toBe("invalid_file_type");
  });

  it("rejects a string where a file is declared", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      formRequest([
        ["title", "T"],
        ["file", "not a file"],
      ]),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { code: string }[] };
    expect(body.issues[0]?.code).toBe("not_a_file");
  });

  it("rejects a missing file field", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(formRequest([["title", "T"]]));
    expect(response.status).toBe(400);
  });

  it("rejects a JSON body sent to a multipart endpoint", async () => {
    const dispatch = createDispatcher(routes, null);
    const response = await dispatch(
      new Request("http://localhost/upload", {
        body: JSON.stringify({ title: "T" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { code: string }[] };
    expect(body.issues[0]?.code).toBe("invalid_form_data");
  });
});

describe("body size limit", () => {
  it("rejects by Content-Length before reading the body", async () => {
    // 本文そのものは上限未満でも、宣言された長さが超えていれば
    // 読まずに落とす（事前判定だけが 413 にできるケース）。
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 100 });
    const request = streamRequest("http://localhost/echo", JSON.stringify({ text: "ok" }), {
      contentType: "application/json",
      headers: { "content-length": "9999" },
    });
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("rejects by the measured size when no length is declared", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 10 });
    const request = streamRequest(
      "http://localhost/echo",
      JSON.stringify({ text: "x".repeat(50) }),
      {
        contentType: "application/json",
        headers: { "content-length": "5" },
      },
    );
    const response = await dispatch(request);
    expect(response.status).toBe(413);
  });

  it("measures multibyte bodies exactly when the length alone cannot decide", async () => {
    // {"text":"あああああ"} は16文字だが UTF-8 では26バイト。
    // 上限20は「文字数 ≦ 上限 < 文字数×3」の範囲にあり、実測で落ちる。
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 20 });
    const request = streamRequest("http://localhost/echo", JSON.stringify({ text: "あああああ" }), {
      contentType: "application/json",
      headers: { "content-length": "5" },
    });
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("accepts a multibyte body whose measured size fits the limit", async () => {
    // 同じ本文（26バイト）でも上限30なら実測で範囲内に収まる。
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 30 });
    const request = streamRequest("http://localhost/echo", JSON.stringify({ text: "あああああ" }), {
      contentType: "application/json",
      headers: { "content-length": "5" },
    });
    const response = await dispatch(request);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ text: "あああああ" });
  });

  it("ignores a non-numeric Content-Length and reads the body", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 1000 });
    const request = streamRequest("http://localhost/echo", JSON.stringify({ text: "ok" }), {
      contentType: "application/json",
      headers: { "content-length": "abc" },
    });
    const response = await dispatch(request);
    expect(response.status).toBe(200);
  });

  it("rejects multipart bodies whose measured total exceeds the limit", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 30 });
    const request = streamRequest("http://localhost/upload", multipartPayload("x".repeat(40)), {
      contentType: "multipart/form-data; boundary=----kamski-test",
    });
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("does not apply the limit when the endpoint declares no body", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 4 });
    const response = await dispatch(
      new Request("http://localhost/nobody", { body: "x".repeat(100), method: "POST" }),
    );
    expect(response.status).toBe(200);
  });

  it("defaults to one megabyte", async () => {
    expect(DEFAULT_MAX_BODY_BYTES).toBe(1_000_000);
    const dispatch = createDispatcher(routes, null);
    const body = JSON.stringify({ text: "x".repeat(1_000_001) });
    const response = await dispatch(
      new Request("http://localhost/echo", {
        body,
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(413);
  });
});

describe("v.file and multipart declarations", () => {
  it("validates the file shape structurally", () => {
    const schema = v.file();
    expect(schema.run(textFile("abc")).ok).toBe(true);
    const partials: unknown[] = [
      "text",
      null,
      {},
      { name: "a" },
      { name: "a", type: "text/plain" },
      { name: "a", size: 1, type: "text/plain" },
      { arrayBuffer: "no", name: "a", size: 1, type: "text/plain" },
      {
        arrayBuffer: async () => new ArrayBuffer(0),
        name: "a",
        size: 1,
        type: "text/plain",
      },
    ];
    for (const value of partials) {
      const result = schema.run(value);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues[0]?.code).toBe("not_a_file");
      }
    }
  });

  it("accepts a file at exactly the declared size limit", () => {
    const schema = v.file({ maxSize: 3 });
    expect(schema.run(textFile("abc")).ok).toBe(true);
    expect(schema.run(textFile("abcd")).ok).toBe(false);
  });

  it("compares file types by MIME essence, ignoring parameters", () => {
    const schema = v.file({ types: ["text/plain"] });
    expect(schema.run(textFile("abc", "a.txt", "text/plain;charset=utf-8")).ok).toBe(true);
    expect(schema.run(textFile("abc", "a.txt", "text/html;charset=utf-8")).ok).toBe(false);
  });

  it("marks multipart declarations distinctly", () => {
    const schema = v.object({ title: v.string() });
    const wrapped = multipart(schema);
    expect(wrapped.kamskiMultipart).toBe(true);
    expect(wrapped.schema).toBe(schema);
    expect(isMultipartBody(wrapped)).toBe(true);
    expect(isMultipartBody(schema)).toBe(false);
    expect(isMultipartBody(null)).toBe(false);
    expect(isMultipartBody({})).toBe(false);
  });
});

import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  DEFAULT_MAX_BODY_BYTES,
  endpoint,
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

function requestWithStreamedBody(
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

describe("body size limit", () => {
  it("rejects by Content-Length before reading the body", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 100 });
    const request = requestWithStreamedBody(
      "http://localhost/echo",
      JSON.stringify({ text: "ok" }),
      {
        contentType: "application/json",
        headers: { "content-length": "9999" },
      },
    );
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("rejects by the measured size when no length is declared", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 10 });
    const request = requestWithStreamedBody(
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
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 20 });
    const request = requestWithStreamedBody(
      "http://localhost/echo",
      JSON.stringify({ text: "あああああ" }),
      {
        contentType: "application/json",
        headers: { "content-length": "5" },
      },
    );
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("accepts a multibyte body whose measured size fits the limit", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 30 });
    const request = requestWithStreamedBody(
      "http://localhost/echo",
      JSON.stringify({ text: "あああああ" }),
      {
        contentType: "application/json",
        headers: { "content-length": "5" },
      },
    );
    const response = await dispatch(request);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ text: "あああああ" });
  });

  it("ignores a non-numeric Content-Length and reads the body", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 1000 });
    const request = requestWithStreamedBody(
      "http://localhost/echo",
      JSON.stringify({ text: "ok" }),
      {
        contentType: "application/json",
        headers: { "content-length": "abc" },
      },
    );
    const response = await dispatch(request);
    expect(response.status).toBe(200);
  });

  it("accepts a JSON body whose byte size is exactly the limit", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 100 });
    const body = JSON.stringify({ text: "x".repeat(89) });
    const request = requestWithStreamedBody("http://localhost/echo", body, {
      contentType: "application/json",
      headers: { "content-length": "100" },
    });
    const response = await dispatch(request);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ text: "x".repeat(89) });
  });

  it("accepts a multipart body whose measured total is exactly the limit", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 30 });
    const request = requestWithStreamedBody(
      "http://localhost/upload",
      multipartPayload("x".repeat(25)),
      {
        contentType: "multipart/form-data; boundary=----kamski-test",
      },
    );
    const response = await dispatch(request);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { size: number; title: string };
    expect(body.title).toBe("hello");
    expect(body.size).toBe(25);
  });

  it("rejects multipart bodies whose measured total exceeds the limit", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 30 });
    const request = requestWithStreamedBody(
      "http://localhost/upload",
      multipartPayload("x".repeat(40)),
      {
        contentType: "multipart/form-data; boundary=----kamski-test",
      },
    );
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

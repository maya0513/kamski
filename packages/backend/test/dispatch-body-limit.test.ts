import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  DEFAULT_MAX_BODY_BYTES,
  defineEndpoint,
  multipart,
} from "../src/index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch-helpers.ts";

const uploadBody = multipart(
  v.object({
    file: v.file({ maxSize: 100, types: ["text/plain"] }),
    title: v.string(),
  }),
);

const upload = defineEndpoint(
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

const echo = defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string() }) },
    method: "POST",
    output: v.object({ text: v.string() }),
    path: "/echo",
  },
  (input) => ({ text: input.body.text }),
);

const noBody = defineEndpoint(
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

  it("rejects a JSON body whose decoded text exceeds the limit the raw bytes fit", async () => {
    const head = new TextEncoder().encode('{"text":"');
    const tail = new TextEncoder().encode('"}');
    const content = new Uint8Array(100).fill(233);
    const raw = new Uint8Array(head.length + content.length + tail.length);
    raw.set(head, 0);
    raw.set(content, head.length);
    raw.set(tail, head.length + content.length);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(raw);
        controller.close();
      },
    });
    const request = new Request("http://localhost/echo", {
      body: stream,
      duplex: "half",
      headers: { "content-type": "application/json" },
      method: "POST",
    } as RequestInit);
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 200 });
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("rejects a JSON request that carries no body as a validation failure", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 100 });
    const response = await dispatch(
      new Request("http://localhost/echo", {
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("validation_failed");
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

describe("multipart body size limit", () => {
  it("accepts a multipart body whose byte size is exactly the limit", async () => {
    const payload = multipartPayload("x".repeat(25));
    const limit = new TextEncoder().encode(payload).length;
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: limit });
    const request = requestWithStreamedBody("http://localhost/upload", payload, {
      contentType: "multipart/form-data; boundary=----kamski-test",
    });
    const response = await dispatch(request);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { size: number; title: string };
    expect(body.title).toBe("hello");
    expect(body.size).toBe(25);
  });

  it("accepts a multipart body whose field upper bound exceeds the limit it fits", async () => {
    const payload = multipartPayload("x".repeat(25)).replace("hello", "x".repeat(200));
    const limit = new TextEncoder().encode(payload).length;
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: limit });
    const request = requestWithStreamedBody("http://localhost/upload", payload, {
      contentType: "multipart/form-data; boundary=----kamski-test",
    });
    const response = await dispatch(request);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { size: number; title: string };
    expect(body.title).toHaveLength(200);
    expect(body.size).toBe(25);
  });

  it("rejects multipart bodies whose byte size exceeds the limit", async () => {
    const payload = multipartPayload("x".repeat(25));
    const limit = new TextEncoder().encode(payload).length - 1;
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: limit });
    const request = requestWithStreamedBody("http://localhost/upload", payload, {
      contentType: "multipart/form-data; boundary=----kamski-test",
    });
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("rejects a multipart body by Content-Length before parsing it", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 100 });
    const request = requestWithStreamedBody(
      "http://localhost/upload",
      multipartPayload("x".repeat(25)),
      {
        contentType: "multipart/form-data; boundary=----kamski-test",
        headers: { "content-length": "9999" },
      },
    );
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("stops reading a multipart body without Content-Length once it passes the limit", async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(1000).fill(0x61));
      },
    });
    const request = new Request("http://localhost/upload", {
      body: stream,
      duplex: "half",
      headers: { "content-type": "multipart/form-data; boundary=----kamski-test" },
      method: "POST",
    } as RequestInit);
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 5000 });
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
    expect(pulls).toBeLessThan(20);
  });

  it("rejects a multipart body whose decoded fields exceed the limit the raw body fits", async () => {
    const boundary = "----kamski-test";
    const head = new TextEncoder().encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\n`,
    );
    const tail = new TextEncoder().encode(`\r\n--${boundary}--\r\n`);
    const content = new Uint8Array(100).fill(233);
    const raw = new Uint8Array(head.length + content.length + tail.length);
    raw.set(head, 0);
    raw.set(content, head.length);
    raw.set(tail, head.length + content.length);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(raw);
        controller.close();
      },
    });
    const request = new Request("http://localhost/upload", {
      body: stream,
      duplex: "half",
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      method: "POST",
    } as RequestInit);
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 200 });
    const response = await dispatch(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "payload_too_large" });
  });

  it("rejects a multipart request that carries no body as invalid form data", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 100 });
    const response = await dispatch(
      new Request("http://localhost/upload", {
        headers: { "content-type": "multipart/form-data; boundary=----kamski-test" },
        method: "POST",
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; issues: { code: string }[] };
    expect(body.error).toBe("validation_failed");
    expect(body.issues[0]?.code).toBe("invalid_form_data");
  });

  it("rejects a multipart body sent without a content type", async () => {
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: 1000 });
    const payload = multipartPayload("x".repeat(25));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(payload));
        controller.close();
      },
    });
    const request = new Request("http://localhost/upload", {
      body: stream,
      duplex: "half",
      method: "POST",
    } as RequestInit);
    const response = await dispatch(request);
    expect(response.status).toBe(415);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("unsupported_media_type");
  });
});

import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, defineEndpoint, multipart } from "../src/index.ts";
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

const routes = [entryOf(upload)];

describe("multipart decoded field totals", () => {
  it("accepts a multipart body whose decoded field total is exactly the limit", async () => {
    const boundary = "----kamski-test";
    const head = new TextEncoder().encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\n`,
    );
    const fileHead = new TextEncoder().encode(
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\n`,
    );
    const tail = new TextEncoder().encode(`\r\n--${boundary}--\r\n`);
    const titleRaw = new Uint8Array(120).fill(233);
    const fileContent = new TextEncoder().encode("hello");
    const raw = new Uint8Array(
      head.length + titleRaw.length + fileHead.length + fileContent.length + tail.length,
    );
    raw.set(head, 0);
    raw.set(titleRaw, head.length);
    raw.set(fileHead, head.length + titleRaw.length);
    raw.set(fileContent, head.length + titleRaw.length + fileHead.length);
    raw.set(tail, head.length + titleRaw.length + fileHead.length + fileContent.length);
    const decodedTitle = new TextDecoder().decode(titleRaw);
    const limit = new TextEncoder().encode(decodedTitle).length + fileContent.length;
    expect(raw.length).toBeLessThan(limit);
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
    const dispatch = createDispatcher(routes, null, { maxBodyBytes: limit });
    const response = await dispatch(request);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { size: number; title: string };
    expect(body.title).toBe(decodedTitle);
    expect(body.size).toBe(5);
  });
});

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

function rawJsonRequest(chunks: Uint8Array[]): Request {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return new Request("http://localhost/echo", {
    body: stream,
    duplex: "half",
    headers: { "content-type": "application/json" },
    method: "POST",
  } as RequestInit);
}

describe("json decoded body totals", () => {
  it("rejects a JSON body whose replacement characters expand past the limit", async () => {
    const head = new TextEncoder().encode('{"text":"');
    const tail = new TextEncoder().encode('"}');
    const invalid = new Uint8Array(30).fill(233);
    const raw = new Uint8Array(head.length + invalid.length + tail.length);
    raw.set(head, 0);
    raw.set(invalid, head.length);
    raw.set(tail, head.length + invalid.length);
    const decodedLength = new TextEncoder().encode(new TextDecoder().decode(raw)).length;
    expect(raw.length).toBeLessThan(decodedLength);
    const dispatch = createDispatcher([entryOf(echo)], null, { maxBodyBytes: raw.length });
    const response = await dispatch(rawJsonRequest([raw]));
    expect(response.status).toBe(413);
  });

  it("accepts a legitimately encoded replacement character at exactly the limit", async () => {
    const body = JSON.stringify({ text: "\uFFFD" });
    const limit = new TextEncoder().encode(body).length;
    const dispatch = createDispatcher([entryOf(echo)], null, { maxBodyBytes: limit });
    const response = await dispatch(rawJsonRequest([new TextEncoder().encode(body)]));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ text: "\uFFFD" });
  });

  it("reads a JSON body delivered in several chunks", async () => {
    const dispatch = createDispatcher([entryOf(echo)], null);
    const response = await dispatch(
      rawJsonRequest([
        new TextEncoder().encode('{"text":"he'),
        new TextEncoder().encode("llo"),
        new TextEncoder().encode('"}'),
      ]),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ text: "hello" });
  });
});

describe("json body chunk shapes", () => {
  it("rejects an empty streamed JSON body as a validation failure", async () => {
    const dispatch = createDispatcher([entryOf(echo)], null);
    const response = await dispatch(rawJsonRequest([]));
    expect(response.status).toBe(400);
  });

  it("reads a JSON body chunk backed by a SharedArrayBuffer", async () => {
    const bytes = new TextEncoder().encode('{"text":"shared"}');
    const shared = new Uint8Array(new SharedArrayBuffer(bytes.length));
    shared.set(bytes);
    const dispatch = createDispatcher([entryOf(echo)], null);
    const response = await dispatch(rawJsonRequest([shared]));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ text: "shared" });
  });
});

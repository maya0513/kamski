import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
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

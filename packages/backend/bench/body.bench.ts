import { bench, group, run } from "mitata";
import { createMemoryCtx } from "../src/context.ts";
import { dispatchRequest, route, type RouteEntry } from "../src/endpoints/dispatch.ts";
import { endpoint, multipart, type Endpoint } from "../src/endpoints/endpoint.ts";
import { v } from "../src/validation/validator-composite.ts";

/**
 * 本文読み取りのベンチ（第2回チューニングで追加）：
 * JSON の本文は「読み取り→サイズ検査（バイト長）→JSON.parse→検証」
 * を通る。サイズ検査が本文全体の再エンコードになっているかを
 * 大きめの本文で見る。multipart はプラットフォームの formData
 * 解析が支配的なはずであり、その内訳の確認用。
 */

const echoText = endpoint(
  {
    auth: "public",
    input: { body: v.object({ data: v.string() }) },
    method: "POST",
    output: v.object({ length: v.number() }),
    path: "/echo-text",
  },
  (input) => ({ length: input.body.data.length }),
);

const uploadBody = multipart(
  v.object({ title: v.string(), upload: v.file({ maxSize: 1_000_000 }) }),
);
const upload = endpoint(
  {
    auth: "public",
    input: {
      body: uploadBody,
    },
    method: "POST",
    output: v.object({ size: v.number(), title: v.string() }),
    path: "/upload",
  },
  (input) => ({ size: input.body.upload.size, title: input.body.title }),
);

const withQuery = endpoint(
  {
    auth: "public",
    input: { query: v.object({ q: v.string() }) },
    method: "GET",
    output: v.object({ q: v.string() }),
    path: "/search",
  },
  (input) => ({ q: input.query.q }),
);

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}
const routes: RouteEntry[] = [entryOf(echoText), entryOf(upload), entryOf(withQuery)];
const ctx = createMemoryCtx();

const bigJsonBody = JSON.stringify({ data: "a".repeat(10_000) });
const bigJsonRequest = (): Request =>
  new Request("http://localhost/echo-text", {
    body: bigJsonBody,
    headers: { "content-type": "application/json" },
    method: "POST",
  });

const multipartRequest = (): Request => {
  const form = new FormData();
  form.set("title", "bench");
  form.set(
    "upload",
    new File([new Uint8Array(50_000)], "bench.bin", { type: "application/octet-stream" }),
  );
  return new Request("http://localhost/upload", { body: form, method: "POST" });
};

const queryRequest = new Request("http://localhost/search?q=hello");

group("body", () => {
  bench("dispatch POST /echo-text (JSON body 10 KB)", async () => {
    await dispatchRequest(routes, bigJsonRequest(), { ctx });
  });
  bench("dispatch POST /upload (multipart, file 50 KB)", async () => {
    await dispatchRequest(routes, multipartRequest(), { ctx });
  });
  bench("dispatch GET /search (query spec + query string)", async () => {
    await dispatchRequest(routes, queryRequest, { ctx });
  });
});

await run();

import { bench, group, run } from "mitata";
import { entryOf } from "./dispatch.test-helpers.ts";
import { createMemoryCtx } from "../../../scripts/test-helpers/memory-ctx.ts";
import { dispatchRequest, type RouteEntry } from "./endpoints/dispatch.ts";
import { defineEndpoint, multipart } from "./endpoints/endpoint.ts";
import { v } from "@kamski-js/validation";

const echoText = defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ data: v.string() }) },
    invalidates: [],
    method: "POST",
    output: v.object({ length: v.number() }),
    path: "/echo-text",
  },
  (input) => ({ length: input.body.data.length }),
);

const uploadBody = multipart(
  v.object({ title: v.string(), upload: v.file({ maxSize: 1_000_000 }) }),
);
const upload = defineEndpoint(
  {
    auth: "public",
    input: {
      body: uploadBody,
    },
    invalidates: [],
    method: "POST",
    output: v.object({ size: v.number(), title: v.string() }),
    path: "/upload",
  },
  (input) => ({ size: input.body.upload.size, title: input.body.title }),
);

const withQuery = defineEndpoint(
  {
    auth: "public",
    input: { query: v.object({ q: v.string() }) },
    method: "GET",
    output: v.object({ q: v.string() }),
    path: "/search",
  },
  (input) => ({ q: input.query.q }),
);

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

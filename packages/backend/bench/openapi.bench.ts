import { bench, group, run } from "mitata";
import { route, type RouteEntry } from "../src/endpoints/dispatch.ts";
import { endpoint, multipart, type Endpoint } from "../src/endpoints/endpoint.ts";
import { generateOpenApi } from "../src/build/openapi.ts";
import { v } from "../src/validation/validator-composite.ts";

/**
 * OpenAPI 生成のベンチ（第2回チューニングで追加）：
 * ビルド時に表の全行を内省情報から変換する処理であり、
 * ビルド時間への寄与を見るためのもの（実行時経路ではない）。
 */

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}

const health = endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ status: v.literal("ok") }),
    path: "/health",
  },
  (): { status: "ok" } => ({ status: "ok" }),
);
const verboseParam = v.optional(v.coerce.number());
const getUser = endpoint(
  {
    auth: "public",
    input: {
      params: v.object({ id: v.string({ minLength: 1 }) }),
      query: v.object({ verbose: verboseParam }),
    },
    method: "GET",
    output: v.object({ age: v.number(), id: v.string(), name: v.string() }),
    path: "/users/[id]",
  },
  (input) => ({ age: 36, id: input.params.id, name: "Ada" }),
);
const tagList = v.array(v.string());
const createUser = endpoint(
  {
    auth: "public",
    input: {
      body: v.object({
        age: v.number({ int: true, min: 0 }),
        name: v.string({ minLength: 1 }),
        tags: tagList,
      }),
    },
    method: "POST",
    output: v.object({ age: v.number(), id: v.string(), name: v.string() }),
    path: "/users",
  },
  (input) => ({ age: input.body.age, id: "1", name: input.body.name }),
);
const uploadBody = multipart(v.object({ upload: v.file({ maxSize: 1000 }) }));
const upload = endpoint(
  {
    auth: "public",
    input: { body: uploadBody },
    method: "POST",
    output: v.object({ size: v.number() }),
    path: "/upload",
  },
  (input) => ({ size: input.body.upload.size }),
);
const fillers: RouteEntry[] = Array.from({ length: 8 }, (_, i) => {
  const filler = endpoint(
    {
      auth: "public",
      method: "GET",
      output: v.object({ status: v.literal("ok") }),
      path: `/filler-${i}/[id]`,
    },
    (): { status: "ok" } => ({ status: "ok" }),
  );
  return entryOf(filler);
});
const routes: RouteEntry[] = [
  ...fillers,
  entryOf(health),
  entryOf(getUser),
  entryOf(createUser),
  entryOf(upload),
];

group("openapi", () => {
  bench("generateOpenApi (12 routes)", () => {
    generateOpenApi(routes, { title: "bench", version: "0.0.0" });
  });
});

await run();

import { bench, group, run } from "mitata";
import { entryOf } from "./dispatch.test-helpers.ts";
import type { RouteEntry } from "./endpoints/dispatch.ts";
import { defineEndpoint, multipart } from "./endpoints/endpoint.ts";
import { generateOpenApi } from "./build/openapi.ts";
import { v } from "@kamski-js/validation";

const health = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ status: v.literal("ok") }),
    path: "/health",
  },
  (): { status: "ok" } => ({ status: "ok" }),
);
const verboseParam = v.optional(v.coerce.number());
const getUser = defineEndpoint(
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
const createUser = defineEndpoint(
  {
    auth: "public",
    input: {
      body: v.object({
        age: v.number({ int: true, min: 0 }),
        name: v.string({ minLength: 1 }),
        tags: tagList,
      }),
    },
    invalidates: [],
    method: "POST",
    output: v.object({ age: v.number(), id: v.string(), name: v.string() }),
    path: "/users",
  },
  (input) => ({ age: input.body.age, id: "1", name: input.body.name }),
);
const uploadBody = multipart(v.object({ upload: v.file({ maxSize: 1000 }) }));
const upload = defineEndpoint(
  {
    auth: "public",
    input: { body: uploadBody },
    invalidates: [],
    method: "POST",
    output: v.object({ size: v.number() }),
    path: "/upload",
  },
  (input) => ({ size: input.body.upload.size }),
);
const fillers: RouteEntry[] = Array.from({ length: 8 }, (_, i) => {
  const filler = defineEndpoint(
    {
      auth: "public",
      input: { params: v.object({ id: v.string() }) },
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

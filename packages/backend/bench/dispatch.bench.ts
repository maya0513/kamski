import { bench, group, run } from "mitata";
import { createMemoryCtx } from "../test/memory-ctx.ts";
import { dispatchRequest, route, type RouteEntry } from "../src/endpoints/dispatch.ts";
import { endpoint, json, requirement, type Endpoint } from "../src/endpoints/endpoint.ts";
import { v } from "../src/validation/composite.ts";

interface BenchUser {
  name: string;
}

const benchUser = requirement<BenchUser, unknown>("benchUser", (request) => {
  const name = request.headers.get("x-bench-user");
  if (name === null) {
    return { ok: false, response: json(401, { error: "unauthorized" }) };
  }
  return { ok: true, value: { name } };
});

const health = endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ status: v.literal("ok") }),
    path: "/health",
  },
  (): { status: "ok" } => ({ status: "ok" }),
);

const getUser = endpoint(
  {
    auth: { requires: [benchUser] },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: v.object({
      age: v.number(),
      id: v.string(),
      name: v.string(),
      requestedBy: v.string(),
    }),
    path: "/users/[id]",
  },
  async (input, ctx: ReturnType<typeof createMemoryCtx>, [user]) => {
    const found = await ctx.db.users.get(input.params.id);
    if (found === undefined) {
      return json(404, { error: "user_not_found" });
    }
    return { age: found.age, id: found.id, name: found.name, requestedBy: user.name };
  },
);

const createUser = endpoint(
  {
    auth: "public",
    input: {
      body: v.object({
        age: v.number({ int: true, min: 0 }),
        name: v.string({ minLength: 1 }),
      }),
    },
    method: "POST",
    output: v.object({ age: v.number(), id: v.string(), name: v.string() }),
    path: "/users",
  },
  async (input, ctx: ReturnType<typeof createMemoryCtx>) => {
    const user = await ctx.db.users.create(input.body);
    return { age: user.age, id: user.id, name: user.name };
  },
);

const getFile = endpoint(
  {
    auth: "public",
    input: { params: v.object({ path: v.string() }) },
    method: "GET",
    output: v.object({ path: v.string() }),
    path: "/files/[...path]",
  },
  (input): { path: string } => ({ path: input.params.path }),
);

const tagList = v.array(v.string());
const search = endpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        q: v.string(),
        tag: v.optional(tagList),
      }),
    },
    method: "GET",
    output: v.object({ ok: v.literal(true) }),
    path: "/search",
  },
  (): { ok: true } => ({ ok: true }),
);

const heavyItem = v.object({
  id: v.number({ int: true, min: 0 }),
  label: v.string({ minLength: 1 }),
  price: v.number({ min: 0 }),
  tags: v.array(v.string()),
});
const heavyAddress = v.object({ city: v.string(), zip: v.string({ minLength: 3 }) });
const heavyCustomer = v.object({
  address: heavyAddress,
  name: v.string({ minLength: 1 }),
});
const heavyBodySchema = v.object({
  customer: heavyCustomer,
  items: v.array(heavyItem),
  note: v.optional(v.string()),
});
const heavyParams = v.object({ shopId: v.string({ minLength: 1 }) });
const dryRun = v.optional(v.coerce.boolean());
const heavyQuery = v.object({ dryRun });
const heavyOrder = endpoint(
  {
    auth: "public",
    input: { body: heavyBodySchema, params: heavyParams, query: heavyQuery },
    method: "POST",
    output: v.object({ count: v.number({ int: true }), total: v.number() }),
    path: "/shops/[shopId]/orders",
  },
  (input) => ({
    count: input.body.items.length,
    total: input.body.items.reduce((sum, item) => sum + item.price, 0),
  }),
);
const heavyBody = JSON.stringify({
  customer: { address: { city: "Kyoto", zip: "600-8001" }, name: "Ada" },
  items: Array.from({ length: 50 }, (_, i) => ({
    id: i,
    label: `item-${i}`,
    price: i * 100,
    tags: ["a", "b", "c"],
  })),
});

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}

const fillers: RouteEntry[] = Array.from({ length: 9 }, (_, i) => {
  const filler = endpoint(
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
  entryOf(getFile),
  entryOf(search),
  entryOf(heavyOrder),
];

const ctx = createMemoryCtx();
await ctx.db.users.create({ age: 36, name: "Ada" });

const healthRequest = new Request("http://localhost/health");
const userRequest = new Request("http://localhost/users/1", {
  headers: { "x-bench-user": "bench" },
});
const missRequest = new Request("http://localhost/nope/nothing");
const fileRequest = new Request("http://localhost/files/a/b/c");
const searchRequest = new Request("http://localhost/search?q=x&tag=a&tag=b&tag=c");
const malformedRequest = new Request("http://localhost/%zz");

group("dispatch", () => {
  bench("dispatch GET /health (public, output check)", async () => {
    await dispatchRequest(routes, healthRequest, { ctx });
  });
  bench("dispatch GET /users/1 (requirement + params + output check)", async () => {
    await dispatchRequest(routes, userRequest, { ctx });
  });
  bench("dispatch POST /users (body validation + output check)", async () => {
    await dispatchRequest(
      routes,
      new Request("http://localhost/users", {
        body: JSON.stringify({ age: 36, name: "Ada" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
      { ctx },
    );
  });
  bench("dispatch POST /users invalid body (400)", async () => {
    await dispatchRequest(
      routes,
      new Request("http://localhost/users", {
        body: JSON.stringify({ age: -1 }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
      { ctx },
    );
  });
  bench("dispatch miss (null, 15 routes)", async () => {
    await dispatchRequest(routes, missRequest, { ctx });
  });
  bench("dispatch GET /files/a/b/c (rest hit)", async () => {
    await dispatchRequest(routes, fileRequest, { ctx });
  });
  bench("dispatch GET /search (array query)", async () => {
    await dispatchRequest(routes, searchRequest, { ctx });
  });
  bench("dispatch POST /shops/1/orders (heavy validation, 50 items)", async () => {
    await dispatchRequest(
      routes,
      new Request("http://localhost/shops/1/orders?dryRun=true", {
        body: heavyBody,
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
      { ctx },
    );
  });
  bench("dispatch GET /%zz (malformed %, miss)", async () => {
    await dispatchRequest(routes, malformedRequest, { ctx });
  });
});

await run();

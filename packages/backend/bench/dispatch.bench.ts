import { bench, group, run } from "mitata";
import { createMemoryCtx } from "../src/context.ts";
import { dispatchRequest, route, type RouteEntry } from "../src/endpoints/dispatch.ts";
import { endpoint, json, requirement, type Endpoint } from "../src/endpoints/endpoint.ts";
import { v } from "../src/validation/validator-composite.ts";

/**
 * ディスパッチのベンチ：統合ハンドラ経由でも単体でも、エンドポイント
 * への要求はすべてこの表引きと関所を通る。ケースは examples/basic の
 * 形（公開の health、requirement 付きのユーザー取得、body 検証付きの
 * 作成）を、表の行数を現実的な規模（14行）にして再現する。
 * rest セグメントと配列クエリのケースは第3回チューニングで追加した
 * （新しい照合規則のコストを継続して見るため）。
 */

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

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}

// 対象5件に、形の違うダミー9件を足して14行の表にする（走査コストを現実的に）。
const fillers: RouteEntry[] = Array.from({ length: 9 }, (_, i) => {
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
  entryOf(getFile),
  entryOf(search),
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
  bench("dispatch miss (null, 14 routes)", async () => {
    await dispatchRequest(routes, missRequest, { ctx });
  });
  bench("dispatch GET /files/a/b/c (rest hit)", async () => {
    await dispatchRequest(routes, fileRequest, { ctx });
  });
  bench("dispatch GET /search (array query)", async () => {
    await dispatchRequest(routes, searchRequest, { ctx });
  });
  bench("dispatch GET /%zz (malformed %, miss)", async () => {
    await dispatchRequest(routes, malformedRequest, { ctx });
  });
});

await run();

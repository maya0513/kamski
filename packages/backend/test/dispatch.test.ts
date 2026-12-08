import { describe, expect, it } from "vite-plus/test";
import { createMemoryCtx } from "../src/memory-ctx.ts";
import {
  createDispatcher,
  endpoint,
  json,
  requirement,
  route,
  v,
  type Endpoint,
  type RouteEntry,
} from "../src/index.ts";

function entryOf(ep: Endpoint): RouteEntry {
  return entryWith(ep, ep.access.kind);
}

function entryWith(ep: Endpoint, auth: string): RouteEntry {
  return route({ auth, endpoint: ep, method: ep.method, path: ep.path, segments: ep.segments });
}

function caller(
  routes: RouteEntry[],
  ctx: unknown,
): (path: string, init?: RequestInit) => Promise<Response> {
  const handler = createDispatcher(routes, ctx);
  return async (path: string, init?: RequestInit): Promise<Response> => {
    const response = await handler(new Request(`http://localhost${path}`, init));
    return response;
  };
}

const healthEp = endpoint(
  { auth: "public", method: "GET", output: v.object({ status: v.literal("ok") }), path: "/health" },
  async (): Promise<{ status: "ok" }> => ({ status: "ok" }),
);

describe("matching and the validation gate", () => {
  it("serves a public endpoint and 404s unknown paths and methods", async () => {
    const call = caller([entryOf(healthEp)], null);
    const ok = await call("/health");
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toEqual({ status: "ok" });
    const missing = await call("/nope");
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toEqual({ error: "not_found" });
    const wrongMethod = await call("/health", { method: "POST" });
    expect(wrongMethod.status).toBe(404);
  });

  it("matches the root path and prefers earlier table entries", async () => {
    const rootEp = endpoint(
      { auth: "public", method: "GET", output: v.object({ root: v.literal(true) }), path: "/" },
      async (): Promise<{ root: true }> => ({ root: true }),
    );
    const root = await caller([entryOf(rootEp)], null)("/");
    expect(root.status).toBe(200);
    const staticEp = endpoint(
      {
        auth: "public",
        method: "GET",
        output: v.object({ which: v.literal("static") }),
        path: "/users/new",
      },
      async (): Promise<{ which: "static" }> => ({ which: "static" }),
    );
    const paramEp = endpoint(
      {
        auth: "public",
        input: { params: v.object({ id: v.string() }) },
        method: "GET",
        output: v.object({ which: v.literal("param") }),
        path: "/users/[id]",
      },
      async (): Promise<{ which: "param" }> => ({ which: "param" }),
    );
    const staticFirst = await caller([entryOf(staticEp), entryOf(paramEp)], null)("/users/new");
    await expect(staticFirst.json()).resolves.toEqual({ which: "static" });
    const paramFirst = await caller([entryOf(paramEp), entryOf(staticEp)], null)("/users/new");
    await expect(paramFirst.json()).resolves.toEqual({ which: "param" });
  });

  it("validates params, percent-decodes them, and passes malformed escapes through as-is", async () => {
    const userEp = endpoint(
      {
        auth: "public",
        input: { params: v.object({ id: v.string({ minLength: 2 }) }) },
        method: "GET",
        output: v.object({ id: v.string() }),
        path: "/users/[id]",
      },
      async (input): Promise<{ id: string }> => ({ id: input.params.id }),
    );
    const call = caller([entryOf(userEp)], null);
    const ok = await call("/users/ab");
    await expect(ok.json()).resolves.toEqual({ id: "ab" });
    const decoded = await call("/users/a%20b");
    await expect(decoded.json()).resolves.toEqual({ id: "a b" });
    const malformed = await call("/users/%E0%A4%A");
    await expect(malformed.json()).resolves.toEqual({ id: "%E0%A4%A" });
    const brokenUtf8 = await call("/users/%E0%A4");
    await expect(brokenUtf8.json()).resolves.toEqual({ id: "%E0%A4" });
    const bad = await call("/users/a");
    expect(bad.status).toBe(400);
    await expect(bad.json()).resolves.toEqual({
      error: "validation_failed",
      issues: [
        {
          path: ["params", "id"],
          code: "too_short",
          message: "id は 2 文字以上でなければなりません",
        },
      ],
    });
  });

  it("validates query with coercion, first value wins for repeated keys", async () => {
    const listEp = endpoint(
      {
        auth: "public",
        input: { query: v.object({ page: v.coerce.number({ int: true, min: 1 }) }) },
        method: "GET",
        output: v.object({ page: v.number() }),
        path: "/list",
      },
      async (input): Promise<{ page: number }> => ({ page: input.query.page }),
    );
    const call = caller([entryOf(listEp)], null);
    const ok = await call("/list?page=2");
    await expect(ok.json()).resolves.toEqual({ page: 2 });
    const repeated = await call("/list?page=2&page=abc");
    expect(repeated.status).toBe(200);
    const notNumeric = await call("/list?page=abc");
    expect(notNumeric.status).toBe(400);
    const body = (await notNumeric.json()) as { issues: { path: string[]; code: string }[] };
    expect(body.issues[0]?.path).toEqual(["query", "page"]);
    expect(body.issues[0]?.code).toBe("not_a_number");
    const missing = await call("/list");
    expect(missing.status).toBe(400);
  });
});

describe("body validation", () => {
  const echoBody = v.object({
    user: v.object({ name: v.string(), zip: v.string({ pattern: /^\d{3}$/u }) }),
  });
  let captured: unknown;
  const echoEp = endpoint(
    {
      auth: "public",
      input: { body: echoBody },
      method: "POST",
      output: v.object({ name: v.string() }),
      path: "/echo",
    },
    async (input): Promise<{ name: string }> => {
      captured = input.body;
      return { name: input.body.user.name };
    },
  );

  it("passes validated, stripped input to the handler", async () => {
    const res = await caller([entryOf(echoEp)], null)("/echo", {
      body: JSON.stringify({ user: { name: "aya", zip: "100", extra: 1 }, other: true }),
      method: "POST",
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ name: "aya" });
    expect(captured).toEqual({ user: { name: "aya", zip: "100" } });
  });

  it("reports nested failures, invalid JSON and an empty body as 400", async () => {
    const call = caller([entryOf(echoEp)], null);
    const nested = await call("/echo", {
      body: JSON.stringify({ user: { name: "aya", zip: "ab" } }),
      method: "POST",
    });
    expect(nested.status).toBe(400);
    await expect(nested.json()).resolves.toEqual({
      error: "validation_failed",
      issues: [
        {
          path: ["body", "user", "zip"],
          code: "pattern_mismatch",
          message: "zip は形式が正しくありません",
        },
      ],
    });
    const invalid = await call("/echo", { body: "{oops", method: "POST" });
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toEqual({
      error: "validation_failed",
      issues: [
        {
          path: ["body"],
          code: "invalid_json",
          message: "body は正しい JSON でなければなりません",
        },
      ],
    });
    const empty = await call("/echo", { method: "POST" });
    expect(empty.status).toBe(400);
    await expect(empty.json()).resolves.toEqual({
      error: "validation_failed",
      issues: [
        {
          path: ["body"],
          code: "not_an_object",
          message: "body はオブジェクトでなければなりません",
        },
      ],
    });
    const blank = await call("/echo", { body: " ", method: "POST" });
    expect(blank.status).toBe(400);
    await expect(blank.json()).resolves.toEqual({
      error: "validation_failed",
      issues: [
        {
          path: ["body"],
          code: "not_an_object",
          message: "body はオブジェクトでなければなりません",
        },
      ],
    });
  });

  it("does not read the body when no body schema is declared", async () => {
    const submitEp = endpoint(
      {
        auth: "public",
        method: "POST",
        output: v.object({ done: v.literal(true) }),
        path: "/submit",
      },
      async (): Promise<{ done: true }> => ({ done: true }),
    );
    const res = await caller([entryOf(submitEp)], null)("/submit", {
      body: "not json",
      method: "POST",
    });
    expect(res.status).toBe(200);
  });
});

describe("access control and requirements", () => {
  const userReq = requirement<{ name: string }, { tenant: string }>("user", (request, ctx) => {
    const name = request.headers.get("x-user");
    if (name === null) {
      return { ok: false, response: json(401, { error: "unauthorized", tenant: ctx.tenant }) };
    }
    return { ok: true, value: { name } };
  });
  const meEp = endpoint(
    {
      auth: { requires: [userReq] },
      method: "GET",
      output: v.object({ name: v.string() }),
      path: "/me",
    },
    async (_input, _ctx, [user]): Promise<{ name: string }> => ({ name: user.name }),
  );

  it("resolves requirements before the handler and passes values in order", async () => {
    const res = await caller([entryOf(meEp)], { tenant: "t1" })("/me", {
      headers: { "x-user": "rin" },
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ name: "rin" });
  });

  it("passes earlier values to dependent requirements and resolves each requirement once", async () => {
    let baseCalls = 0,
      dependentCalls = 0;
    const baseReq = requirement<{ name: string }, unknown>("base", () => {
        baseCalls += 1;
        return { ok: true, value: { name: "rin" } };
      }),
      dependentReq = requirement(
        "dependent",
        [baseReq],
        (_request, _ctx, [base]) => {
          dependentCalls += 1;
          return { ok: true, value: `hello ${base.name}` };
        },
      ),
      chainEp = endpoint(
        {
          auth: { requires: [baseReq, dependentReq] },
          method: "GET",
          output: v.object({ greeting: v.string(), name: v.string() }),
          path: "/chain",
        },
        async (_input, _ctx, [base, greeting]): Promise<{ greeting: string; name: string }> => ({
          greeting,
          name: base.name,
        }),
      );
    const res = await caller([entryOf(chainEp)], null)("/chain");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ greeting: "hello rin", name: "rin" });
    expect(baseCalls).toBe(1);
    expect(dependentCalls).toBe(1);
  });

  it("fails closed when a requirement's dependency is not satisfied by the declaration", async () => {
    let called = false;
    const baseReq = requirement<number, unknown>("base2", () => ({ ok: true, value: 1 })),
      dependentReq = requirement(
        "dependent2",
        [baseReq],
        (_request, _ctx, [value]) => ({ ok: true, value }),
      ),
      ep = endpoint(
        { auth: { requires: [baseReq] }, method: "GET", output: v.object({ ok: v.boolean() }), path: "/forged" },
        async (): Promise<{ ok: boolean }> => {
          called = true;
          return { ok: true };
        },
      ),
      forged = {
        ...ep,
        access: { kind: "required", requires: [dependentReq] },
      } as unknown as Endpoint;
    const res = await caller([entryOf(forged)], null)("/forged");
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({ error: "forbidden" });
    expect(called).toBe(false);
  });

  it("returns the requirement's denial response and never calls the handler", async () => {
    let called = false;
    const denyEp = endpoint(
      {
        auth: {
          requires: [
            requirement<never, unknown>("deny", () => ({
              ok: false,
              response: json(403, { error: "no" }),
            })),
          ],
        },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/deny",
      },
      async (): Promise<{ ok: boolean }> => {
        called = true;
        return { ok: true };
      },
    );
    const res = await caller([entryOf(denyEp)], null)("/deny");
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({ error: "no" });
    expect(called).toBe(false);
    const unauthenticated = await caller([entryOf(meEp)], { tenant: "t1" })("/me");
    expect(unauthenticated.status).toBe(401);
    await expect(unauthenticated.json()).resolves.toEqual({ error: "unauthorized", tenant: "t1" });
  });

  it("turns a throwing requirement into a 500", async () => {
    const boomReq = requirement<never, unknown>("boom", () => {
      throw new Error("kaboom");
    });
    const ep = endpoint(
      {
        auth: { requires: [boomReq] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/boom",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const res = await caller([entryOf(ep)], null)("/boom");
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "internal_error" });
  });

  it("fails closed when the table and the declaration disagree about access", async () => {
    const asRequired = entryWith(healthEp, "required"),
      asPublic = entryWith(meEp, "public"),
      asNone = entryWith(healthEp, "none"),
      ctx = { tenant: "t1" },
      headers = { headers: { "x-user": "rin" } };
    const fromRequired = await caller([asRequired], ctx)(asRequired.path, headers);
    expect(fromRequired.status).toBe(403);
    await expect(fromRequired.json()).resolves.toEqual({ error: "forbidden" });
    const fromPublic = await caller([asPublic], ctx)(asPublic.path, headers);
    expect(fromPublic.status).toBe(403);
    const fromNone = await caller([asNone], ctx)(asNone.path, headers);
    expect(fromNone.status).toBe(403);
  });
});

describe("handler results", () => {
  it("passes a directly returned Response through untouched", async () => {
    const businessEp = endpoint(
      { auth: "public", method: "GET", output: v.object({ id: v.string() }), path: "/missing" },
      async (): Promise<Response> => json(404, { error: "user_not_found" }),
    );
    const res = await caller([entryOf(businessEp)], null)("/missing");
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: "user_not_found" });
    const createdEp = endpoint(
      { auth: "public", method: "POST", output: v.object({ id: v.string() }), path: "/things" },
      async (): Promise<Response> => json(201, { id: "t1" }),
    );
    const created = await caller([entryOf(createdEp)], null)("/things", { method: "POST" });
    expect(created.status).toBe(201);
  });

  it("turns handler exceptions into 500 and output mismatches into 500 without leaking", async () => {
    const boomEp = endpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/boom" },
      async (): Promise<{ ok: boolean }> => {
        throw new Error("secret internals");
      },
    );
    const boom = await caller([entryOf(boomEp)], null)("/boom");
    expect(boom.status).toBe(500);
    await expect(boom.json()).resolves.toEqual({ error: "internal_error" });
    const badEp = endpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/bad" },
      async (): Promise<{ ok: boolean }> => ({ ok: "yes" }) as unknown as { ok: boolean },
    );
    const bad = await caller([entryOf(badEp)], null)("/bad");
    expect(bad.status).toBe(500);
    await expect(bad.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("strips undeclared keys from responses and passes ctx through by identity", async () => {
    const ctx = { tag: "the-ctx" };
    let seenCtx: unknown;
    const leakyEp = endpoint(
      { auth: "public", method: "GET", output: v.object({ id: v.string() }), path: "/leaky" },
      async (_input, innerCtx): Promise<{ id: string }> => {
        seenCtx = innerCtx;
        return { id: "1", secret: "do-not-leak" } as { id: string };
      },
    );
    const res = await caller([entryOf(leakyEp)], ctx)("/leaky");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ id: "1" });
    expect(seenCtx).toBe(ctx);
  });
});

describe("createMemoryCtx", () => {
  it("creates, gets and lists users in memory", async () => {
    const ctx = createMemoryCtx(),
      first = await ctx.db.users.create({ age: 20, name: "aya" }),
      second = await ctx.db.users.create({ age: 30, name: "rin" });
    expect(first).toEqual({ age: 20, id: "1", name: "aya" });
    expect(second.id).toBe("2");
    await expect(ctx.db.users.get("1")).resolves.toEqual(first);
    await expect(ctx.db.users.get("missing")).resolves.toBeUndefined();
    await expect(ctx.db.users.list()).resolves.toEqual([first, second]);
  });
});

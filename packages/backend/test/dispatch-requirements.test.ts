import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  endpoint,
  requirement,
  route,
  v,
  type Endpoint,
  type RouteEntry,
} from "../src/index.ts";

function entryOf(ep: Endpoint): RouteEntry {
  return route({
    auth: ep.access.kind,
    endpoint: ep,
    method: ep.method,
    path: ep.path,
    segments: ep.segments,
  });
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

describe("requirement dependencies at dispatch", () => {
  it("passes earlier values to dependent requirements and resolves each requirement once", async () => {
    let baseCalls = 0,
      dependentCalls = 0;
    const baseReq = requirement<{ name: string }, unknown>("base", () => {
        baseCalls += 1;
        return { ok: true, value: { name: "rin" } };
      }),
      dependentReq = requirement("dependent", [baseReq], (_request, _ctx, [base]) => {
        dependentCalls += 1;
        return { ok: true, value: `hello ${base.name}` };
      }),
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
      dependentReq = requirement("dependent2", [baseReq], (_request, _ctx, [value]) => ({
        ok: true,
        value,
      })),
      ep = endpoint(
        {
          auth: { requires: [baseReq] },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/forged",
        },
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
});

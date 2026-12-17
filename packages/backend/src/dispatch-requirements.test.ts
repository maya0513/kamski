import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, defineRequirement, type Endpoint } from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf, caller } from "./dispatch.test-helpers.ts";

describe("requirement dependencies at dispatch", () => {
  it("passes earlier values to dependent requirements and resolves each requirement once", async () => {
    let baseCalls = 0,
      dependentCalls = 0;
    const baseReq = defineRequirement<{ name: string }, unknown>("base", () => {
        baseCalls += 1;
        return { ok: true, value: { name: "rin" } };
      }),
      dependentReq = defineRequirement("dependent", [baseReq], (_request, _ctx, [base]) => {
        dependentCalls += 1;
        return { ok: true, value: `hello ${base.name}` };
      }),
      chainEp = defineEndpoint(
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
    const baseReq = defineRequirement<number, unknown>("base2", () => ({ ok: true, value: 1 })),
      dependentReq = defineRequirement("dependent2", [baseReq], (_request, _ctx, [value]) => ({
        ok: true,
        value,
      })),
      ep = defineEndpoint(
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

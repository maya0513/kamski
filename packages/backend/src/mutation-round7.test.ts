import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, defineEndpoint, multipart, defineRequirement } from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

describe("validator boundaries", () => {
  it("rejects values that do not match a global pattern", () => {
    const schema = v.string({ pattern: /^a+$/gu });
    expect(schema.run("aaa").ok).toBe(true);
    expect(schema.run("b").ok).toBe(false);
    expect(schema.run("aaa").ok).toBe(true);
  });

  it("keeps a __proto__ field as a normal own property", () => {
    const shape = Object.fromEntries([["__proto__", v.string()]]);
    const schema = v.object(shape);
    const result = schema.run(JSON.parse('{"__proto__":"x"}') as unknown);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const descriptor = Object.getOwnPropertyDescriptor(result.value, "__proto__");
    expect(descriptor).toEqual({
      configurable: true,
      enumerable: true,
      value: "x",
      writable: true,
    });
  });
});

describe("dispatch boundaries", () => {
  it("hands an empty dependency list to requirements without dependencies", async () => {
    const seen: unknown[] = [];
    const probe = defineRequirement("probe", [], (_request, _ctx, deps) => {
      seen.push(deps);
      return { ok: true, value: true };
    });
    const ep = defineEndpoint(
      {
        auth: { requires: [probe] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/probe",
      },
      () => ({ ok: true }),
    );
    const response = await createDispatcher(
      [entryOf(ep)],
      null,
    )(new Request("http://localhost/probe"));
    expect(response.status).toBe(200);
    expect(seen).toEqual([[]]);
  });

  it("does not mark 404 responses as no-store", async () => {
    const ep = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/only" },
      () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(ep)], null);
    const methodMiss = await dispatch(new Request("http://localhost/only", { method: "POST" }));
    expect(methodMiss.status).toBe(404);
    expect(methodMiss.headers.get("x-content-type-options")).toBe("nosniff");
    expect(methodMiss.headers.get("cache-control")).toBeNull();
    const pathMiss = await dispatch(new Request("http://localhost/absent"));
    expect(pathMiss.status).toBe(404);
    expect(pathMiss.headers.get("x-content-type-options")).toBe("nosniff");
    expect(pathMiss.headers.get("cache-control")).toBeNull();
  });

  it("accepts a multipart field total exactly at the byte limit", async () => {
    const body = multipart(v.object({ title: v.string() }));
    const ep = defineEndpoint(
      {
        auth: "public",
        input: { body },
        invalidates: [],
        method: "POST",
        output: v.object({ title: v.string() }),
        path: "/form",
      },
      (input) => ({ title: input.body.title }),
    );
    const form = new FormData();
    form.set("title", `${"あ".repeat(9)}aaa`);
    const request = {
      body: null,
      formData: async () => form,
      headers: new Headers({ "content-type": "multipart/form-data; boundary=x" }),
      method: "POST",
      url: "http://localhost/form",
    } as unknown as Request;
    const dispatch = createDispatcher([entryOf(ep)], null, { maxBodyBytes: 30 });
    const response = await dispatch(request);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ title: `${"あ".repeat(9)}aaa` });
  });
});

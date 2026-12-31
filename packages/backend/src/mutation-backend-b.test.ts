import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { createDispatcher, csv, defineEndpoint } from "./index.ts";
import {
  csvValueResponse,
  declaredErrorInfo,
  declaredResponse,
} from "./endpoints/declared-response.ts";
import { stampResponse } from "./endpoints/dispatch-input.ts";
import { resolveRequirements } from "./endpoints/dispatch-shared.ts";

import { entryOf, okHandler } from "./dispatch.test-helpers.ts";

const schema = v.object({ ok: v.boolean() });

describe("declared responses", () => {
  it("lists error headers only for declared header sets", () => {
    const endpoint = {
      errors: {
        400: { headers: {}, schema },
        409: { headers: { "x-a": { required: true } }, schema },
      },
      output: schema,
      responseHeaders: {},
    };
    expect(declaredErrorInfo(endpoint as never)).toEqual({
      errorHeaders: { 409: [{ name: "x-a", required: true }] },
      errorStatuses: [400, 409],
      noContent: false,
      rawErrorStatuses: [],
      responseHeaders: [],
    });
  });

  it("accepts a +json error body and a redirect with location", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        errors: { 409: v.object({ error: v.literal("conflict") }) },
        method: "GET",
        output: schema,
        path: "/x",
      },
      okHandler,
    );
    const conflict = await declaredResponse(
      endpoint,
      Response.json(
        { error: "conflict" },
        { headers: { "content-type": "application/vnd.example+json" }, status: 409 },
      ),
      { outputSchema: schema, rawEssences: [] },
    );
    expect(conflict.status).toBe(409);
    const redirect = new Response(null, { headers: { location: "/elsewhere" }, status: 302 });
    await expect(
      declaredResponse(endpoint, redirect, { outputSchema: schema, rawEssences: [] }),
    ).resolves.toBe(redirect);
  });

  it("answers validation failure when the error body cannot be cloned", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        errors: { 409: v.object({ error: v.literal("conflict") }) },
        method: "GET",
        output: schema,
        path: "/x",
      },
      okHandler,
    );
    const disturbed = Response.json({ error: "conflict" }, { status: 409 });
    await disturbed.text();
    const response = await declaredResponse(endpoint, disturbed, {
      outputSchema: schema,
      rawEssences: [],
    });
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "response_validation_failed" });
    const conflictSchema = v.object({ error: v.literal("conflict") });
    const optional = defineEndpoint(
      {
        auth: "public",
        errors: { 409: v.optional(conflictSchema) },
        method: "GET",
        output: schema,
        path: "/optional",
      },
      okHandler,
    );
    const malformed = await declaredResponse(
      optional,
      new Response("not json", {
        headers: { "content-type": "application/json" },
        status: 409,
      }),
      { outputSchema: schema, rawEssences: [] },
    );
    expect(malformed.status).toBe(500);
    await expect(malformed.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("answers a csv stream with the declared status", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        invalidates: [],
        method: "POST",
        output: csv([{ name: "actor_id", value: (row: { actor: string }) => row.actor }]),
        path: "/rows",
        status: 201,
      },
      async () => [],
    );
    const actor = "a";
    async function* rows(): AsyncGenerator<{ actor: string }> {
      yield { actor };
    }
    const response = await csvValueResponse(endpoint, rows());
    expect(response.status).toBe(201);
    await expect(response.text()).resolves.toBe("actor_id\na\n");
  });

  it("closes a csv stream after a done result", async () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: csv([{ name: "actor_id", value: (row: { actor: string }) => row.actor }]),
        path: "/rows",
      },
      async () => [],
    );
    let calls = 0;
    const rows = {
      [Symbol.asyncIterator](): AsyncIterator<{ actor: string }> {
        return {
          async next(): Promise<IteratorResult<{ actor: string }>> {
            calls += 1;
            return calls === 1
              ? { done: true, value: undefined }
              : { done: false, value: { actor: "late" } };
          },
        };
      },
    };
    const response = await csvValueResponse(endpoint, rows);
    await expect(response.text()).resolves.toBe("actor_id\n");
    const plain = await csvValueResponse(endpoint, { actor: "a" });
    expect(plain.status).toBe(500);
  });
});

describe("dispatch plumbing", () => {
  it("hands requirements the declared deps", async () => {
    const seen: unknown[] = [];
    const make = (name: string, dependsOn?: unknown[]): Record<string, unknown> => ({
      ...(dependsOn === undefined ? {} : { dependsOn }),
      name,
      resolve: (_request: Request, _ctx: unknown, deps: unknown) => {
        seen.push(deps);
        return { ok: true, value: name };
      },
    });
    const entry = {
      endpoint: {
        access: { kind: "required", requires: [make("a"), make("b", [])] },
      },
    };
    await resolveRequirements({
      ctx: null,
      entry: entry as never,
      freshEmptyDeps: true,
      request: new Request("http://x/"),
      trackDeps: true,
    });
    expect(seen).toEqual([[], []]);
    seen.length = 0;
    await resolveRequirements({
      ctx: null,
      entry: entry as never,
      freshEmptyDeps: false,
      request: new Request("http://x/"),
      trackDeps: false,
    });
    expect(seen).toEqual([[], []]);
  });

  it("stamps the request id from the snapshot", () => {
    const snapshot = {
      headers: new Headers(),
      method: "GET",
      requestId: "req-1",
      url: "http://x/x",
    };
    const stamped = stampResponse(
      new Response("ok"),
      new Request("http://x/x"),
      {
        snapshot,
      },
      [],
    );
    expect(stamped.headers.get("x-request-id")).toBe("req-1");
    expect(stamped.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("returns a requirement refusal without invoking the handler", async () => {
    let invoked = false;
    const endpoint = defineEndpoint(
      {
        auth: {
          requires: [
            {
              name: "gate",
              resolve: async () => ({
                ok: false as const,
                response: Response.json({ error: "no" }, { status: 403 }),
              }),
            } as never,
          ],
        },
        method: "GET",
        output: schema,
        path: "/gated",
      },
      async () => {
        invoked = true;
        return { ok: true };
      },
    );
    const dispatch = createDispatcher([entryOf(endpoint)], null);
    const response = await dispatch(new Request("http://x/gated"));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "no" });
    expect(invoked).toBe(false);
  });
});

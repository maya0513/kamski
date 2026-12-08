import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import {
  endpoint,
  isEndpoint,
  json,
  multipart,
  requirement,
  v,
  type EndpointCallInput,
  type EndpointCallOutput,
} from "../src/index.ts";

const output = v.object({ ok: v.boolean() });

const okHandler = async (): Promise<{ ok: boolean }> => ({ ok: true });

describe("endpoint declaration", () => {
  it("records method, path, segments, input and access as declared", () => {
    const params = v.object({ id: v.string() }),
      ep = endpoint(
        { auth: "public", input: { params }, method: "GET", output, path: "/users/[id]" },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      );
    expect(ep.method).toBe("GET");
    expect(ep.path).toBe("/users/[id]");
    expect(ep.segments).toEqual([
      { kind: "static", value: "users" },
      { kind: "param", name: "id" },
    ]);
    expect(ep.access).toEqual({ kind: "public" });
    expect(ep.input.params).toBe(params);
    expect(ep.output).toBe(output);
    expect(isEndpoint(ep)).toBe(true);
  });

  it("defaults input to an empty spec and normalizes required access", () => {
    const req = requirement<{ name: string }, unknown>("who", () => ({
        ok: true,
        value: { name: "n" },
      })),
      ep = endpoint(
        { auth: { requires: [req] }, method: "DELETE", output, path: "/things/[id]" },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      );
    expect(ep.input).toEqual({});
    expect(ep.access.kind).toBe("required");
    if (ep.access.kind === "required") {
      expect(ep.access.requires).toEqual([req]);
    }
  });

  it("isEndpoint rejects everything else", () => {
    expect(isEndpoint(null)).toBe(false);
    expect(isEndpoint(undefined)).toBe(false);
    expect(isEndpoint({})).toBe(false);
    expect(isEndpoint("endpoint")).toBe(false);
    expect(isEndpoint(42)).toBe(false);
  });

  it("passes input, ctx and resolved values to the handler untouched", async () => {
    const ctx = { tag: "ctx" },
      seen: unknown[] = [],
      ep = endpoint(
        { auth: "public", method: "POST", output, path: "/x" },
        async (input, innerCtx, resolved): Promise<{ ok: boolean }> => {
          seen.push(input, innerCtx, resolved);
          return { ok: true };
        },
      ),
      input = { body: { a: 1 }, params: {}, query: {} },
      resolved = [{ name: "u" }];
    await expect(ep.handler(input, ctx, resolved)).resolves.toEqual({ ok: true });
    expect(seen[0]).toBe(input);
    expect(seen[1]).toBe(ctx);
    expect(seen[2]).toBe(resolved);
  });
});

describe("endpoint declaration errors", () => {
  it("rejects a missing or invalid auth declaration (default is deny)", () => {
    const base = { method: "GET", output, path: "/x" };
    expect(() => endpoint(base as never, okHandler)).toThrow("must declare auth");
    expect(() => endpoint({ ...base, auth: "private" } as never, okHandler)).toThrow(
      "must declare auth",
    );
    expect(() => endpoint({ ...base, auth: { requires: "nope" } } as never, okHandler)).toThrow(
      "must declare auth",
    );
    expect(() => endpoint({ ...base, auth: null } as never, okHandler)).toThrow(
      "must declare auth",
    );
  });

  it("rejects a missing output schema and an invalid method", () => {
    expect(() =>
      endpoint({ auth: "public", method: "GET", path: "/x" } as never, okHandler),
    ).toThrow("must declare an output schema");
    expect(() =>
      endpoint({ auth: "public", method: "FETCH", output, path: "/x" } as never, okHandler),
    ).toThrow("method is invalid");
    expect(() => endpoint(null as never, okHandler)).toThrow("options must be an object");
    expect(() => endpoint("nope" as never, okHandler)).toThrow("options must be an object");
    expect(() =>
      endpoint({ auth: "public", method: "GET", output: {}, path: "/x" } as never, okHandler),
    ).toThrow("must declare an output schema");
    expect(() =>
      endpoint({ auth: "public", method: "GET", output, path: 42 } as never, okHandler),
    ).toThrow("path must be a string");
  });

  it("rejects an empty requires list (required must require something)", () => {
    expect(() =>
      endpoint({ auth: { requires: [] }, method: "GET", output, path: "/x" } as never, okHandler),
    ).toThrow("empty requires list");
  });

  it("accepts every supported method and rejects the empty method", () => {
    for (const method of ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"] as const) {
      expect(endpoint({ auth: "public", method, output, path: "/x" }, okHandler).method).toBe(
        method,
      );
    }
    expect(() =>
      endpoint({ auth: "public", method: "", output, path: "/x" } as never, okHandler),
    ).toThrow("method is invalid");
  });

  it("rejects v.coerce in one field of a multi-field params or body object", () => {
    const base = { auth: "public" as const, method: "GET" as const, output, path: "/x" };
    expect(() =>
      endpoint(
        { ...base, input: { params: v.object({ n: v.coerce.number(), slug: v.string() }) } },
        okHandler,
      ),
    ).toThrow("uses v.coerce in params");
    expect(() =>
      endpoint(
        { ...base, input: { body: v.object({ slug: v.string(), n: v.coerce.number() }) } },
        okHandler,
      ),
    ).toThrow("uses v.coerce in body");
  });

  it("rejects v.coerce outside query at declaration time", () => {
    const base = { auth: "public" as const, method: "GET" as const, output, path: "/x" };
    expect(() =>
      endpoint({ ...base, input: { params: v.object({ n: v.coerce.number() }) } }, okHandler),
    ).toThrow("uses v.coerce in params");
    expect(() => endpoint({ ...base, input: { params: v.coerce.number() } }, okHandler)).toThrow(
      "uses v.coerce in params",
    );
    expect(() =>
      endpoint({ ...base, input: { body: v.object({ n: v.coerce.number() }) } }, okHandler),
    ).toThrow("uses v.coerce in body");
    const coerceField = v.optional(v.coerce.number());
    const nestedBody = v.array(v.object({ n: coerceField }));
    expect(() => endpoint({ ...base, input: { body: nestedBody } }, okHandler)).toThrow(
      "uses v.coerce in body",
    );
    const multipartBody = multipart(v.object({ n: v.coerce.number() }));
    expect(() => endpoint({ ...base, input: { body: multipartBody } }, okHandler)).toThrow(
      "uses v.coerce in body",
    );
    const unionBody = v.union([v.object({ n: v.coerce.number() }), v.object({ s: v.string() })]);
    expect(() => endpoint({ ...base, input: { body: unionBody } }, okHandler)).toThrow(
      "uses v.coerce in body",
    );
    const plainUnion = v.union([v.object({ n: v.number() }), v.object({ s: v.string() })]);
    expect(() => endpoint({ ...base, input: { body: plainUnion } }, okHandler)).not.toThrow();
    expect(() =>
      endpoint({ ...base, input: { query: v.object({ n: v.coerce.number() }) } }, okHandler),
    ).not.toThrow();
  });

  it("rejects malformed paths at declaration time", () => {
    const base = { auth: "public" as const, method: "GET" as const, output };
    expect(() => endpoint({ ...base, path: "users" }, okHandler)).toThrow("must start with");
    expect(() => endpoint({ ...base, path: "/[1bad]" }, okHandler)).toThrow("invalid param name");
    expect(() => endpoint({ ...base, path: "/[id]/[id]" }, okHandler)).toThrow(
      "duplicate param name",
    );
    expect(() => endpoint({ ...base, path: "/foo[bar]" }, okHandler)).toThrow("malformed segment");
  });
});

describe("requirement", () => {
  it("keeps the name and resolves sync and async results", async () => {
    const syncReq = requirement<number, unknown>("sync", () => ({ ok: true, value: 1 })),
      asyncReq = requirement<number, unknown>("async", async () => ({ ok: true, value: 2 })),
      request = new Request("http://localhost/");
    expect(syncReq.name).toBe("sync");
    await expect(syncReq.resolve(request, null)).resolves.toEqual({ ok: true, value: 1 });
    await expect(asyncReq.resolve(request, null)).resolves.toEqual({ ok: true, value: 2 });
  });
});

describe("call types for generated clients", () => {
  it("derives the call input and output from the declaration", () => {
    const ep = endpoint(
      {
        auth: "public",
        input: {
          body: v.object({ text: v.string() }),
          query: v.object({ n: v.coerce.number() }),
        },
        method: "POST",
        output: v.object({ echo: v.string() }),
        path: "/echo",
      },
      (input) => ({ echo: input.body.text }),
    );
    expectTypeOf<EndpointCallInput<typeof ep>>().toExtend<{
      body: { text: string };
      query: { n: number };
    }>();
    expectTypeOf<{
      body: { text: string };
      query: { n: number };
    }>().toExtend<EndpointCallInput<typeof ep>>();
    expectTypeOf<EndpointCallOutput<typeof ep>>().toEqualTypeOf<{ echo: string }>();
  });

  it("uses the input side of a bare coercing schema", () => {
    const ep = endpoint(
      {
        auth: "public",
        input: { query: v.coerce.number() },
        method: "GET",
        output,
        path: "/count",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    expectTypeOf<EndpointCallInput<typeof ep>>().toEqualTypeOf<{ query: string }>();
  });

  it("drops undeclared input positions", () => {
    const ep = endpoint(
      { auth: "public", method: "GET", output, path: "/health" },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const empty: EndpointCallInput<typeof ep> = {};
    expect(Object.keys(empty)).toEqual([]);
    expectTypeOf<EndpointCallOutput<typeof ep>>().toEqualTypeOf<{ ok: boolean }>();
  });
});

describe("json", () => {
  it("builds a JSON response and maps undefined to null", async () => {
    const res = json(201, { a: 1 });
    expect(res.status).toBe(201);
    expect(res.headers.get("content-type")).toContain("application/json");
    await expect(res.json()).resolves.toEqual({ a: 1 });
    const empty = json(200, undefined);
    await expect(empty.json()).resolves.toBeNull();
  });
});

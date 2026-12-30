import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import {
  defineEndpoint,
  json,
  multipart,
  noContent,
  raw,
  defineRequirement,
  withResponse,
  type EndpointCallInput,
  type EndpointCallOutput,
} from "./index.ts";
import { v, makeSchema } from "@kamski-js/validation";
import { isEndpoint, isRawOutput, isWithResponse } from "./endpoints/endpoint.ts";
import { bodyFieldShapes } from "./internal.ts";

import { okHandler } from "./dispatch.test-helpers.ts";

const output = v.object({ ok: v.boolean() });
const restSegments = v.array(v.string());

describe("endpoint declaration", () => {
  it("records method, path, segments, input and access as declared", () => {
    const params = v.object({ id: v.string() }),
      ep = defineEndpoint(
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
    const req = defineRequirement<{ name: string }, unknown>("who", () => ({
        ok: true,
        value: { name: "n" },
      })),
      ep = defineEndpoint(
        { auth: { requires: [req] }, method: "DELETE", invalidates: [], output, path: "/things" },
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
      ep = defineEndpoint(
        { auth: "public", method: "POST", invalidates: [], output, path: "/x" },
        async (input, innerCtx, resolved): Promise<{ ok: boolean }> => {
          seen.push(input, innerCtx, resolved);
          return { ok: true };
        },
      ),
      input = { body: { a: 1 }, headers: {}, params: {}, query: {} },
      resolved = [{ name: "u" }];
    expect(await ep.handler(input, ctx, resolved)).toEqual({ ok: true });
    expect(seen[0]).toBe(input);
    expect(seen[1]).toBe(ctx);
    expect(seen[2]).toBe(resolved);
  });
});

describe("endpoint declaration errors", () => {
  it("rejects a missing or invalid auth declaration (default is deny)", () => {
    const base = { method: "GET", output, path: "/x" };
    expect(() => defineEndpoint(base as never, okHandler)).toThrow("must declare auth");
    expect(() => defineEndpoint({ ...base, auth: "private" } as never, okHandler)).toThrow(
      "must declare auth",
    );
    expect(() =>
      defineEndpoint({ ...base, auth: { requires: "nope" } } as never, okHandler),
    ).toThrow("must declare auth");
    expect(() => defineEndpoint({ ...base, auth: null } as never, okHandler)).toThrow(
      "must declare auth",
    );
  });

  it("rejects a missing output schema and an invalid method", () => {
    expect(() =>
      defineEndpoint({ auth: "public", method: "GET", path: "/x" } as never, okHandler),
    ).toThrow("must declare an output schema");
    expect(() =>
      defineEndpoint({ auth: "public", method: "FETCH", output, path: "/x" } as never, okHandler),
    ).toThrow(
      'endpoint method must be one of DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT: received "FETCH"',
    );
    expect(() =>
      defineEndpoint({ auth: "public", method: 42, output, path: "/x" } as never, okHandler),
    ).toThrow("received number");
    expect(() => defineEndpoint(null as never, okHandler)).toThrow("options must be an object");
    expect(() => defineEndpoint("nope" as never, okHandler)).toThrow("options must be an object");
    expect(() =>
      defineEndpoint({ auth: "public", method: "GET", output: {}, path: "/x" } as never, okHandler),
    ).toThrow("must declare an output schema");
    expect(() =>
      defineEndpoint({ auth: "public", method: "GET", output, path: 42 } as never, okHandler),
    ).toThrow("path must be a string");
  });

  it("rejects an empty requires list (required must require something)", () => {
    expect(() =>
      defineEndpoint(
        { auth: { requires: [] }, method: "GET", output, path: "/x" } as never,
        okHandler,
      ),
    ).toThrow("empty requires list");
  });

  it("accepts every supported method and rejects the empty method", () => {
    for (const method of ["DELETE", "GET", "OPTIONS", "PATCH", "POST", "PUT"] as const) {
      expect(
        defineEndpoint({ auth: "public", invalidates: [], method, output, path: "/x" }, okHandler)
          .method,
      ).toBe(method);
    }
    expect(
      defineEndpoint(
        { auth: "public", method: "HEAD", output: noContent(), path: "/x" },
        async () => undefined,
      ).method,
    ).toBe("HEAD");
    expect(() =>
      defineEndpoint({ auth: "public", method: "", output, path: "/x" } as never, okHandler),
    ).toThrow("endpoint method must be one of");
  });

  it("rejects malformed paths at declaration time", () => {
    const base = { auth: "public" as const, method: "GET" as const, output };
    expect(() => defineEndpoint({ ...base, path: "users" }, okHandler)).toThrow("must start with");
    expect(() => defineEndpoint({ ...base, path: "/[1bad]" }, okHandler)).toThrow(
      "must start with a letter or underscore",
    );
    expect(() => defineEndpoint({ ...base, path: "/[id]/[id]" }, okHandler)).toThrow(
      "appears more than once",
    );
    expect(() => defineEndpoint({ ...base, path: "/foo[bar]" }, okHandler)).toThrow("is malformed");
  });
});

describe("endpoint params declarations", () => {
  it("rejects a parameterized path without a params declaration", () => {
    const base = { auth: "public" as const, method: "GET" as const, output };
    expect(() => defineEndpoint({ ...base, path: "/users/[id]" }, okHandler)).toThrow(
      "does not declare its path parameters in input.params: id",
    );
    expect(() => defineEndpoint({ ...base, path: "/files/[...path]" }, okHandler)).toThrow(
      "does not declare its path parameters in input.params: path",
    );
    expect(() => defineEndpoint({ ...base, path: "/[a]/[b]" }, okHandler)).toThrow(
      "does not declare its path parameters in input.params: a, b",
    );
  });

  it("rejects params declarations that do not match the path parameters", () => {
    const base = { auth: "public" as const, method: "GET" as const, output };
    expect(() =>
      defineEndpoint(
        { ...base, input: { params: v.object({ name: v.string() }) }, path: "/users/[id]" },
        okHandler,
      ),
    ).toThrow("do not match its path parameters (not declared: id; not in the path: name)");
    expect(() =>
      defineEndpoint(
        { ...base, input: { params: v.object({ id: v.string() }) }, path: "/users/[id]/[slug]" },
        okHandler,
      ),
    ).toThrow("do not match its path parameters (not declared: slug)");
    expect(() =>
      defineEndpoint(
        {
          ...base,
          input: { params: v.object({ extra: v.string(), id: v.string() }) },
          path: "/users/[id]",
        },
        okHandler,
      ),
    ).toThrow("do not match its path parameters (not in the path: extra)");
    expect(() =>
      defineEndpoint(
        { ...base, input: { params: v.object({ id: v.string() }) }, path: "/users" },
        okHandler,
      ),
    ).toThrow("do not match its path parameters (not in the path: id)");
  });

  it("rejects a params schema that cannot name the path parameters", () => {
    const base = { auth: "public" as const, method: "GET" as const, output };
    expect(() =>
      defineEndpoint({ ...base, input: { params: v.string() }, path: "/users/[id]" }, okHandler),
    ).toThrow("must declare input.params as an object schema naming its path parameters: id");
    const handwritten = makeSchema<Record<string, string>>((value) => ({
      ok: true,
      value: value as Record<string, string>,
    }));
    expect(() =>
      defineEndpoint({ ...base, input: { params: handwritten }, path: "/users/[id]" }, okHandler),
    ).toThrow(
      "endpoint GET /users/[id] declares its params schema without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema",
    );
  });

  it("accepts params declarations that name exactly the path parameters", () => {
    const base = { auth: "public" as const, method: "GET" as const, output };
    expect(() =>
      defineEndpoint(
        {
          ...base,
          input: { params: v.object({ path: restSegments }) },
          path: "/files/[...path]",
        },
        okHandler,
      ),
    ).not.toThrow();
    expect(() =>
      defineEndpoint({ ...base, input: { params: v.object({}) }, path: "/users" }, okHandler),
    ).not.toThrow();
  });
});

describe("requirement", () => {
  it("keeps the name and resolves sync and async results", async () => {
    const syncReq = defineRequirement<number, unknown>("sync", () => ({ ok: true, value: 1 })),
      asyncReq = defineRequirement<number, unknown>("async", async () => ({ ok: true, value: 2 })),
      request = new Request("http://localhost/");
    expect(syncReq.name).toBe("sync");
    expect(syncReq.dependsOn).toEqual([]);
    expect(await syncReq.resolve(request, null, [])).toEqual({ ok: true, value: 1 });
    expect(await asyncReq.resolve(request, null, [])).toEqual({ ok: true, value: 2 });
  });
});

describe("call types for generated clients", () => {
  it("derives the call input and output from the declaration", () => {
    const ep = defineEndpoint(
      {
        auth: "public",
        input: {
          body: v.object({ text: v.string() }),
          query: v.object({ n: v.coerce.number() }),
        },
        invalidates: [],
        method: "POST",
        output: v.object({ echo: v.string() }),
        path: "/echo",
      },
      (input) => ({ echo: input.body.text }),
    );
    expectTypeOf<EndpointCallInput<typeof ep>>().toExtend<{
      body: { text: string };
      query: { n: string };
    }>();
    expectTypeOf<{
      body: { text: string };
      query: { n: string };
    }>().toExtend<EndpointCallInput<typeof ep>>();
    expectTypeOf<EndpointCallOutput<typeof ep>>().toEqualTypeOf<{ echo: string }>();
  });

  it("uses the input side of a bare coercing schema", () => {
    const ep = defineEndpoint(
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
    const ep = defineEndpoint(
      { auth: "public", method: "GET", output, path: "/health" },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const empty: EndpointCallInput<typeof ep> = {};
    expect(Object.keys(empty)).toEqual([]);
    expectTypeOf<EndpointCallOutput<typeof ep>>().branded.toEqualTypeOf<{ ok: boolean }>();
  });
});

describe("withResponse", () => {
  it("wraps a value with no extras by default", () => {
    const wrapped = withResponse({ ok: true });
    expect(isWithResponse(wrapped)).toBe(true);
    expect(wrapped.value).toEqual({ ok: true });
    expect(wrapped.headers).toEqual({});
    expect(wrapped.setCookies).toEqual([]);
    expect(isWithResponse({ ok: true })).toBe(false);
    expect(isWithResponse(null)).toBe(false);
  });

  it("collects headers and a single cookie", () => {
    const wrapped = withResponse("x", { headers: { "x-a": "1" }, setCookie: "sid=1; Path=/" });
    expect(wrapped.headers).toEqual({ "x-a": "1" });
    expect(wrapped.setCookies).toEqual(["sid=1; Path=/"]);
  });

  it("copies a list of cookies", () => {
    const cookies = ["a=1", "b=2"];
    const wrapped = withResponse("x", { setCookie: cookies });
    cookies.push("c=3");
    expect(wrapped.setCookies).toEqual(["a=1", "b=2"]);
  });
});

describe("raw output", () => {
  it("marks a media type as a raw output declaration", () => {
    const declared = raw("text/event-stream");
    expect(isRawOutput(declared)).toBe(true);
    expect(declared.contentType).toBe("text/event-stream");
    expect(isRawOutput(v.string())).toBe(false);
    expect(isRawOutput(null)).toBe(false);
  });

  it("lets an endpoint declare a raw output instead of a schema", () => {
    const ep = defineEndpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/feed" },
      async (): Promise<Response> => new Response("hi"),
    );
    expect(isEndpoint(ep)).toBe(true);
    expect(isRawOutput(ep.output)).toBe(true);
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

describe("bodyFieldShapes", () => {
  it("reports required, array, and kind from an object body declaration", () => {
    const aliases = v.array(v.optional(v.string())),
      photos = v.array(v.file()),
      tags = v.optional(v.array(v.string())),
      body = v.object({
        aliases,
        date: v.date(),
        email: v.email(),
        len: v.optional(v.coerce.number()),
        name: v.string(),
        note: v.optional(v.string()),
        photos,
        tags,
      });
    expect(bodyFieldShapes(body)).toEqual({
      aliases: { array: true, kind: "string", required: true },
      date: { format: "date", kind: "string", required: true },
      email: { format: "email", kind: "string", required: true },
      len: { kind: "coerce-number" },
      name: { kind: "string", required: true },
      note: { kind: "string" },
      photos: { array: true, kind: "file", required: true },
      tags: { array: true, kind: "string" },
    });
  });

  it("unwraps a multipart body declaration", () => {
    const inner = v.object({ title: v.string() });
    expect(bodyFieldShapes(multipart(inner))).toEqual({
      title: { kind: "string", required: true },
    });
  });

  it("returns undefined without an object body declaration", () => {
    expect(bodyFieldShapes(undefined)).toBeUndefined();
    expect(bodyFieldShapes(v.string())).toBeUndefined();
    expect(bodyFieldShapes(makeSchema(() => ({ ok: true, value: {} })))).toBeUndefined();
  });
});

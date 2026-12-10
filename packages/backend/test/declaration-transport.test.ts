import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { assertFilePlacement } from "../src/endpoints/declaration-checks.ts";
import {
  createDispatcher,
  endpoint,
  hasUndescribedBody,
  multipart,
  raw,
  route,
  v,
  type Endpoint,
  type EndpointCallInput,
  type RouteEntry,
} from "../src/index.ts";
import { makeSchema } from "../src/validation/schema.ts";

const output = v.object({ ok: v.boolean() });

const multipartBody = multipart(
  v.object({ flag: v.coerce.boolean(), n: v.coerce.number(), photo: v.file() }),
);

const okHandler = async (): Promise<{ ok: boolean }> => ({ ok: true });

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}

describe("v.coerce placement follows the transport", () => {
  it("accepts v.coerce where the transport delivers strings: query, params and multipart bodies", () => {
    const base = { auth: "public" as const, output };
    expect(() =>
      endpoint(
        {
          ...base,
          input: { query: v.object({ n: v.coerce.number() }) },
          method: "GET",
          path: "/x",
        },
        okHandler,
      ),
    ).not.toThrow();
    expect(() =>
      endpoint(
        {
          ...base,
          input: { params: v.object({ n: v.coerce.number(), slug: v.string() }) },
          method: "GET",
          path: "/x/[slug]/[n]",
        },
        okHandler,
      ),
    ).not.toThrow();
    expect(() =>
      endpoint({ ...base, input: { body: multipartBody }, method: "POST", path: "/x" }, okHandler),
    ).not.toThrow();
  });

  it("rejects v.coerce in a JSON body at declaration time", () => {
    const base = { auth: "public" as const, method: "GET" as const, output, path: "/x" };
    expect(() =>
      endpoint(
        { ...base, input: { body: v.object({ slug: v.string(), n: v.coerce.number() }) } },
        okHandler,
      ),
    ).toThrow("uses v.coerce in a JSON body");
    expect(() => endpoint({ ...base, input: { body: v.coerce.number() } }, okHandler)).toThrow(
      "uses v.coerce in a JSON body",
    );
    const coerceField = v.optional(v.coerce.number());
    const nestedBody = v.array(v.object({ n: coerceField }));
    expect(() => endpoint({ ...base, input: { body: nestedBody } }, okHandler)).toThrow(
      "uses v.coerce in a JSON body",
    );
    const unionBody = v.union([v.object({ n: v.coerce.boolean() }), v.object({ s: v.string() })]);
    expect(() => endpoint({ ...base, input: { body: unionBody } }, okHandler)).toThrow(
      "uses v.coerce in a JSON body",
    );
    const plainUnion = v.union([v.object({ n: v.number() }), v.object({ s: v.string() })]);
    expect(() => endpoint({ ...base, input: { body: plainUnion } }, okHandler)).not.toThrow();
  });

  it("rejects v.coerce in an output schema at declaration time", () => {
    const base = { auth: "public" as const, method: "GET" as const, path: "/x" };
    expect(() => endpoint({ ...base, output: v.coerce.number() }, async () => 1)).toThrow(
      "uses v.coerce in output",
    );
    expect(() =>
      endpoint({ ...base, output: v.object({ n: v.coerce.boolean() }) }, async () => ({ n: true })),
    ).toThrow("uses v.coerce in output");
    expect(() => endpoint({ ...base, output: raw("text/plain") }, okHandler)).not.toThrow();
  });

  it("rejects v.file outside a multipart body at declaration time", () => {
    const base = { auth: "public" as const, method: "POST" as const, output };
    expect(() =>
      endpoint(
        { ...base, input: { params: v.object({ f: v.file() }) }, path: "/x/[f]" },
        okHandler,
      ),
    ).toThrow("declares v.file in params");
    expect(() =>
      endpoint({ ...base, input: { query: v.object({ f: v.file() }) }, path: "/x" }, okHandler),
    ).toThrow("declares v.file in query");
    expect(() =>
      endpoint({ ...base, input: { body: v.object({ f: v.file() }) }, path: "/x" }, okHandler),
    ).toThrow("declares v.file in body");
    const optionalFileBody = v.object({ f: v.optional(v.file()) });
    expect(() =>
      endpoint({ ...base, input: { body: optionalFileBody }, path: "/x" }, okHandler),
    ).toThrow("declares v.file in body");
    const arrayFileBody = v.object({ f: v.array(v.file()) });
    expect(() =>
      endpoint({ ...base, input: { body: arrayFileBody }, path: "/x" }, okHandler),
    ).toThrow("declares v.file in body");
    const unionFileBody = v.object({ f: v.union([v.file(), v.string()]) });
    expect(() =>
      endpoint({ ...base, input: { body: unionFileBody }, path: "/x" }, okHandler),
    ).toThrow("declares v.file in body");
  });

  it("joins multiple names in params problem messages", () => {
    const base = { auth: "public" as const, method: "GET" as const, output };
    expect(() =>
      endpoint({ ...base, input: { params: v.string() }, path: "/users/[id]/[slug]" }, okHandler),
    ).toThrow("must declare input.params as an object schema naming its path parameters: id, slug");
    expect(() =>
      endpoint({ ...base, input: { params: v.object({}) }, path: "/users/[id]/[slug]" }, okHandler),
    ).toThrow("do not match its path parameters (not declared: id, slug)");
    expect(() =>
      endpoint(
        {
          ...base,
          input: {
            params: v.object({ id: v.string(), other: v.string(), stray: v.string() }),
          },
          path: "/users/[id]",
        },
        okHandler,
      ),
    ).toThrow("do not match its path parameters (not in the path: other, stray)");
  });

  it("converts coerced path params before the handler runs", async () => {
    const page = endpoint(
      {
        auth: "public",
        input: { params: v.object({ page: v.coerce.number({ int: true, min: 1 }) }) },
        method: "GET",
        output: v.object({ page: v.number() }),
        path: "/pages/[page]",
      },
      async (input): Promise<{ page: number }> => ({ page: input.params.page }),
    );
    const dispatch = createDispatcher([entryOf(page)], null);
    const ok = await dispatch(new Request("http://localhost/pages/2"));
    await expect(ok.json()).resolves.toEqual({ page: 2 });
    const notNumeric = await dispatch(new Request("http://localhost/pages/abc"));
    expect(notNumeric.status).toBe(400);
    const body = (await notNumeric.json()) as { issues: { code: string; path: string[] }[] };
    expect(body.issues[0]?.path).toEqual(["params", "page"]);
    expect(body.issues[0]?.code).toBe("not_a_number");
  });
});

describe("hand-written schemas at declaration positions", () => {
  it("rejects hand-written schemas that carry no description at positions with declaration rules", () => {
    const handwritten = makeSchema<{ ok: boolean }>((value) => ({
      ok: true,
      value: value as { ok: boolean },
    }));
    const base = { auth: "public" as const, method: "POST" as const, output, path: "/x" };
    expect(() => endpoint({ ...base, input: { body: handwritten } }, okHandler)).toThrow(
      "endpoint POST /x declares its JSON body schema without a description",
    );
    expect(() => endpoint({ ...base, input: { query: handwritten } }, okHandler)).toThrow(
      "endpoint POST /x declares its query schema without a description",
    );
    expect(() => endpoint({ ...base, output: handwritten }, okHandler)).toThrow(
      "endpoint POST /x declares its output schema without a description",
    );
    expect(() => endpoint({ ...base, input: { params: handwritten } }, okHandler)).toThrow(
      "endpoint POST /x declares its params schema without a description",
    );
  });

  it("requires a description for a JSON body schema in the file placement check itself", () => {
    const handwritten = makeSchema<{ ok: boolean }>((value) => ({
      ok: true,
      value: value as { ok: boolean },
    }));
    expect(() => {
      assertFilePlacement("body", handwritten, { method: "POST", path: "/x" });
    }).toThrow("endpoint POST /x declares its JSON body schema without a description");
  });

  it("verifies hand-written schemas that carry a description instead of waving them through", () => {
    const described = makeSchema<{ ok: boolean }>(
      (value) => ({ ok: true, value: value as { ok: boolean } }),
      { kind: "object", shape: { ok: { kind: "boolean" } } },
    );
    const base = { auth: "public" as const, method: "POST" as const, output, path: "/x" };
    expect(() => endpoint({ ...base, input: { body: described } }, okHandler)).not.toThrow();
    const describedCoerce = makeSchema<{ ok: boolean }>(
      (value) => ({ ok: true, value: value as { ok: boolean } }),
      { kind: "object", shape: { ok: { kind: "coerce-boolean" } } },
    );
    expect(() => endpoint({ ...base, input: { body: describedCoerce } }, okHandler)).toThrow(
      "uses v.coerce in a JSON body",
    );
  });

  it("still accepts a hand-written schema in a multipart body, which has no placement rules", () => {
    const handwritten = makeSchema<{ ok: boolean }>((value) => ({
      ok: true,
      value: value as { ok: boolean },
    }));
    const base = { auth: "public" as const, method: "POST" as const, output, path: "/x" };
    expect(() =>
      endpoint({ ...base, input: { body: multipart(handwritten) } }, okHandler),
    ).not.toThrow();
  });
});

const optionalCoerceBoolean = v.optional(v.coerce.boolean());

const surveyBody = multipart(
  v.object({
    agree: v.coerce.boolean(),
    count: v.coerce.number({ int: true, min: 1 }),
    subscribe: optionalCoerceBoolean,
  }),
);

const surveyOutput = v.object({
  agree: v.boolean(),
  count: v.number(),
  subscribe: v.optional(v.boolean()),
});

const survey = endpoint(
  {
    auth: "public",
    input: { body: surveyBody },
    method: "POST",
    output: surveyOutput,
    path: "/survey",
  },
  (input) => ({
    agree: input.body.agree,
    count: input.body.count,
    ...(input.body.subscribe === undefined ? {} : { subscribe: input.body.subscribe }),
  }),
);

function surveyRequest(entries: readonly (readonly [string, string])[]): Request {
  const form = new FormData();
  for (const [name, value] of entries) {
    form.append(name, value);
  }
  return new Request("http://localhost/survey", { body: form, method: "POST" });
}

describe("multipart endpoints with coerced scalar fields", () => {
  const dispatch = createDispatcher([entryOf(survey)], null);

  it("converts numeric and boolean strings before the handler runs", async () => {
    const response = await dispatch(
      surveyRequest([
        ["count", "3"],
        ["agree", "on"],
        ["subscribe", "false"],
      ]),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ agree: true, count: 3, subscribe: false });
  });

  it("leaves an absent optional coerced field undefined instead of inventing a value", async () => {
    const response = await dispatch(
      surveyRequest([
        ["count", "1"],
        ["agree", "true"],
      ]),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ agree: true, count: 1 });
  });

  it("rejects strings the coercion does not accept", async () => {
    const badNumber = await dispatch(
      surveyRequest([
        ["count", "three"],
        ["agree", "true"],
      ]),
    );
    expect(badNumber.status).toBe(400);
    const badBoolean = await dispatch(
      surveyRequest([
        ["count", "1"],
        ["agree", "yes"],
      ]),
    );
    expect(badBoolean.status).toBe(400);
    const body = (await badBoolean.json()) as {
      issues: { code: string; path: (string | number)[] }[];
    };
    expect(body.issues[0]).toMatchObject({ code: "not_a_boolean", path: ["body", "agree"] });
  });

  it("reports a missing required coerced field as required, never as a default", async () => {
    const response = await dispatch(surveyRequest([["count", "1"]]));
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      issues: { code: string; path: (string | number)[] }[];
    };
    expect(body.issues[0]).toMatchObject({ code: "required", path: ["body", "agree"] });
  });
});

describe("call input types follow the transport", () => {
  it("propagates input types through optional, array, and multipart wrappers", () => {
    const inner = v.object({
        len: v.optional(v.coerce.number()),
        scores: v.array(v.coerce.number()),
        title: v.string(),
      }),
      ep = endpoint(
        { auth: "public", input: { body: multipart(inner) }, method: "POST", output, path: "/w" },
        okHandler,
      );
    expectTypeOf<EndpointCallInput<typeof ep>>().toExtend<{
      body: { len?: string; scores: string[]; title: string };
    }>();
    expectTypeOf<{
      body: { len?: string; scores: string[]; title: string };
    }>().toExtend<EndpointCallInput<typeof ep>>();
  });

  it("types both coerced query fields as the strings the transport delivers", () => {
    const ep = endpoint(
      {
        auth: "public",
        input: { query: v.object({ flag: v.coerce.boolean(), n: v.coerce.number() }) },
        method: "GET",
        output,
        path: "/flags",
      },
      okHandler,
    );
    expectTypeOf<EndpointCallInput<typeof ep>>().toExtend<{
      query: { flag: string; n: string };
    }>();
    expectTypeOf<{ query: { flag: string; n: string } }>().toExtend<EndpointCallInput<typeof ep>>();
  });
});

describe("hasUndescribedBody", () => {
  it("is false for described bodies and for no body", () => {
    const described = v.object({ title: v.string() });
    expect(hasUndescribedBody(undefined)).toBe(false);
    expect(hasUndescribedBody(v.string())).toBe(false);
    expect(hasUndescribedBody(described)).toBe(false);
    expect(hasUndescribedBody(multipart(described))).toBe(false);
  });

  it("is true when the body schema carries no description", () => {
    const handWritten = makeSchema(() => ({ ok: true, value: {} })),
      wrapped = v.object({ title: handWritten });
    expect(hasUndescribedBody(handWritten)).toBe(true);
    expect(hasUndescribedBody(multipart(handWritten))).toBe(true);
    expect(hasUndescribedBody(wrapped)).toBe(true);
  });
});

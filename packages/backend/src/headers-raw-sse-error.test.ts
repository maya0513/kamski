import { describe, expect, it } from "vite-plus/test";
import {
  defineEndpoint,
  generateOpenApi,
  raw,
  defineRequirement,
  defineRoute,
  sse,
  typedSseResponse,
} from "./index.ts";
import { v, makeSchema } from "@kamski-js/validation";
import { headerFieldNames } from "./endpoints/declaration-checks-headers.ts";

import { caller, entryOf } from "./dispatch.test-helpers.ts";
import { manager } from "./session.test-helpers.ts";

const errorSchema = v.object({ code: v.literal("stream_error"), message: v.string() });
const okOutput = v.object({ ok: v.boolean() });

function declareHeaders(headers: never): () => unknown {
  return () =>
    defineEndpoint(
      { auth: "public", input: { headers }, method: "GET", output: okOutput, path: "/bad-headers" },
      () => ({ ok: true }),
    );
}

function declareSseError(error: never): () => unknown {
  return () =>
    defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: sse({ tick: v.number() }, { error }),
        path: "/events",
      },
      async function* gen() {
        yield { data: 1, event: "tick" };
      },
    );
}

async function* failing(): AsyncGenerator {
  yield { data: 1, event: "tick" };
  throw new Error("source boom");
}

async function* failingText(): AsyncGenerator {
  yield { data: 1, event: "tick" };
  const failure: unknown = "plain failure";
  throw failure;
}

const countHeader = v.optional(v.coerce.number({ int: true, min: 0 }));
const headersOutput = v.object({
  count: v.union([v.number(), v.null()]),
  token: v.string(),
});
const csrfHeaderSchema = v.object({ "x-csrf-token": v.optional(v.string()) });
const traceHeaderSchema = v.object({ "x-trace": v.optional(v.string()) });
const headerSchema = v.object({ "x-count": countHeader, "X-Token": v.string({ minLength: 2 }) });

describe("input.headers", () => {
  it("names no headers for a schema without an object description", () => {
    expect(headerFieldNames(v.string())).toEqual([]);
    expect(headerFieldNames(headerSchema)).toEqual(["x-count", "X-Token"]);
  });
  const ep = defineEndpoint(
    {
      auth: "public",
      input: { headers: headerSchema },
      method: "GET",
      output: headersOutput,
      path: "/headers",
    },
    (input) => ({ count: input.headers["x-count"] ?? null, token: input.headers["X-Token"] }),
  );
  const call = caller([entryOf(ep)], {});

  it("delivers declared headers validated and coerced", async () => {
    const response = await call("/headers", {
      headers: { "x-count": "3", "x-token": "abc", "x-undeclared": "ignored" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 3, token: "abc" });
  });
  it("omits absent optional headers", async () => {
    const response = await call("/headers", { headers: { "x-token": "abc" } });
    expect(await response.json()).toEqual({ count: null, token: "abc" });
  });

  it("answers 400 when a required header is missing or invalid", async () => {
    const missing = await call("/headers");
    expect(missing.status).toBe(400);
    const body = (await missing.json()) as { issues: { path: unknown[] }[] };
    expect(body.issues[0]?.path).toEqual(["headers", "X-Token"]);
    const invalid = await call("/headers", { headers: { "x-count": "-1", "x-token": "abc" } });
    expect(invalid.status).toBe(400);
  });

  it("rejects headers declarations that are not object schemas", () => {
    expect(declareHeaders(v.string() as never)).toThrow(
      "must declare input.headers as an object schema",
    );
  });

  it("rejects invalid and repeated header names", () => {
    const invalid = v.object({ "bad name": v.string() });
    expect(declareHeaders(invalid as never)).toThrow("invalid header name");
    const repeated = v.object({ "X-Test": v.string(), "x-test": v.string() });
    expect(declareHeaders(repeated as never)).toThrow("more than once");
  });

  it("rejects v.file and undescribed schemas in headers", () => {
    const withFile = v.object({ "x-file": v.file() });
    expect(declareHeaders(withFile as never)).toThrow("v.file in headers");
    const bare = makeSchema((value) => ({ ok: true, value }));
    expect(declareHeaders(bare as never)).toThrow("without a description");
  });

  it("merges a declared header with the CSRF header parameter in OpenAPI", () => {
    const sessions = manager();
    const sessionReq = sessions.sessionRequirement();
    const guarded = defineEndpoint(
      {
        auth: { requires: [sessionReq, sessions.csrfRequirement(sessionReq)] },
        input: { headers: csrfHeaderSchema },
        invalidates: [],
        method: "POST",
        output: okOutput,
        path: "/guarded",
      },
      () => ({ ok: true }),
    );
    const doc = generateOpenApi([entryOf(guarded)], { title: "API", version: "1" });
    expect(JSON.stringify(doc)).toContain('"name":"x-csrf-token","required":true');
  });

  it("keeps an optional declared header optional beside a requirement header", () => {
    const guard = defineRequirement("trace", async () => ({ ok: true as const, value: "t" }), {
      openapi: { headerParameter: { name: "x-trace", required: false } },
    });
    const guarded = defineEndpoint(
      {
        auth: { requires: [guard] },
        input: { headers: traceHeaderSchema },
        method: "GET",
        output: okOutput,
        path: "/traced",
      },
      () => ({ ok: true }),
    );
    const doc = generateOpenApi([entryOf(guarded)], { title: "API", version: "1" });
    expect(JSON.stringify(doc)).toContain('"name":"x-trace","required":false');
    expect(JSON.stringify(doc).match(/"name":"x-trace"/gu)).toHaveLength(1);
  });

  it("reflects declared headers in OpenAPI", () => {
    const doc = generateOpenApi(
      [
        defineRoute({
          auth: "public",
          endpoint: ep,
          method: ep.method,
          path: ep.path,
          segments: ep.segments,
        }),
      ],
      { title: "API", version: "1" },
    ) as { paths: Record<string, { get: { parameters: Record<string, unknown>[] } }> };
    const parameters = doc.paths["/headers"]?.get.parameters ?? [];
    expect(parameters).toContainEqual({
      in: "header",
      name: "x-count",
      required: false,
      schema: { minimum: 0, type: "integer" },
    });
    expect(parameters).toContainEqual({
      in: "header",
      name: "X-Token",
      required: true,
      schema: { minLength: 2, type: "string" },
    });
  });
});

describe("raw with several content types", () => {
  it("records every declared content type", () => {
    const declared = raw(["image/png", "image/svg+xml; charset=utf-8"]);
    expect(declared.contentType).toBe("image/png");
    expect(declared.contentTypes).toEqual(["image/png", "image/svg+xml; charset=utf-8"]);
  });

  it("rejects empty, repeated, and invalid declarations", () => {
    expect(() => raw([])).toThrow("at least one content type");
    expect(() => raw(["image/png", "image/png; charset=utf-8"])).toThrow("repeat the media type");
    expect(() => raw(["image/png", "not a type"])).toThrow("raw content type must be a media type");
    expect(() => raw([42 as never])).toThrow("raw content type must be a media type");
  });

  const ep = defineEndpoint(
    {
      auth: "public",
      errors: { 404: raw(["text/plain", "application/json"]) },
      input: { query: v.object({ kind: v.string() }) },
      method: "GET",
      output: raw(["image/png", "image/svg+xml; charset=utf-8"]),
      path: "/thumb",
    },
    (input) => {
      if (input.query.kind === "missing") {
        return new Response("{}", {
          headers: { "content-type": "application/json" },
          status: 404,
        });
      }
      if (input.query.kind === "svg") {
        return new Response("<svg/>", {
          headers: { "content-type": "image/svg+xml; charset=utf-8" },
        });
      }
      if (input.query.kind === "png") {
        return new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } });
      }
      return new Response("no", { headers: { "content-type": "text/html" } });
    },
  );
  const call = caller([entryOf(ep)], {});

  it("accepts a response whose content type is one of the declared ones", async () => {
    expect((await call("/thumb?kind=png")).status).toBe(200);
    expect((await call("/thumb?kind=svg")).status).toBe(200);
    expect((await call("/thumb?kind=missing")).status).toBe(404);
  });

  it("rejects a response outside the declared content types", async () => {
    const response = await call("/thumb?kind=html");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "response_validation_failed" });
  });

  it("lists every declared content type in OpenAPI", () => {
    const doc = generateOpenApi(
      [
        defineRoute({
          auth: "public",
          endpoint: ep,
          method: ep.method,
          path: ep.path,
          segments: ep.segments,
        }),
      ],
      { title: "API", version: "1" },
    ) as {
      paths: Record<
        string,
        { get: { responses: Record<string, { content: Record<string, unknown> }> } }
      >;
    };
    const responses = doc.paths["/thumb"]?.get.responses ?? {};
    expect(Object.keys(responses["200"]?.content ?? {})).toEqual([
      "image/png",
      "image/svg+xml; charset=utf-8",
    ]);
    expect(Object.keys(responses["404"]?.content ?? {})).toContain("text/plain");
  });
});

describe("sse error declaration", () => {
  const events = { tick: v.number() };

  it("records the declared error schema", () => {
    const declared = sse(events, { error: errorSchema });
    expect(declared.error).toBe(errorSchema);
    expect(sse(events).error).toBeUndefined();
  });

  it("rejects an event named error", () => {
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: sse({ error: v.string(), tick: v.number() }),
          path: "/events",
        },
        async function* gen() {
          yield { data: 1, event: "tick" };
        },
      ),
    ).toThrow('sse event "error"');
  });

  it("rejects an error declaration that is not a described schema", () => {
    expect(declareSseError({} as never)).toThrow("sse error that is not a schema");
    const bare = makeSchema((value) => ({ ok: true, value }));
    expect(declareSseError(bare as never)).toThrow("without a description");
    const coerced = v.object({ code: v.coerce.number(), message: v.string() });
    expect(declareSseError(coerced as never)).toThrow("v.coerce in output");
    const withFile = v.object({ code: v.file(), message: v.string() });
    expect(declareSseError(withFile as never)).toThrow("v.file in events");
  });

  it("includes the error event in OpenAPI", () => {
    const ep = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: sse(events, { error: errorSchema }),
        path: "/events",
      },
      async function* gen() {
        yield { data: 1, event: "tick" };
      },
    );
    const doc = generateOpenApi(
      [
        defineRoute({
          auth: "public",
          endpoint: ep,
          method: ep.method,
          path: ep.path,
          segments: ep.segments,
        }),
      ],
      { title: "API", version: "1" },
    );
    expect(JSON.stringify(doc)).toContain('"const":"error"');
    expect(JSON.stringify(doc)).toContain('"const":"stream_error"');
  });
});

describe("typedSseResponse stream errors", () => {
  const events = { tick: v.number() };

  it("emits the declared error event and closes", async () => {
    const seen: string[] = [];
    const response = typedSseResponse(events, failing(), {
      errorSchema,
      onInvalidEvent: (error) => {
        seen.push(error.message);
      },
    });
    const text = await response.text();
    expect(text).toContain("event: tick");
    expect(text).toContain(
      'event: error\ndata: {"code":"stream_error","message":"the event stream failed"}',
    );
    expect(text).not.toContain("source boom");
    expect(seen.join(" ")).toContain("source boom");
  });

  it("closes without an error event when none is declared", async () => {
    const response = typedSseResponse(events, failing());
    expect(await response.text()).toBe("event: tick\ndata: 1\n\n");
  });

  it("closes without an error event when the schema rejects the error data", async () => {
    const strict = v.object({ code: v.literal("other"), message: v.string() });
    const seen: string[] = [];
    const response = typedSseResponse(events, failing(), {
      errorSchema: strict,
      onInvalidEvent: (error) => {
        seen.push(error.issues[0]?.code ?? "");
      },
    });
    expect(await response.text()).toBe("event: tick\ndata: 1\n\n");
    expect(seen).toHaveLength(1);
  });

  it("closes quietly when the schema rejects and no listener is declared", async () => {
    const strict = v.object({ code: v.literal("other"), message: v.string() });
    const response = typedSseResponse(events, failing(), { errorSchema: strict });
    expect(await response.text()).toBe("event: tick\ndata: 1\n\n");
  });

  it("stringifies a non-Error throw", async () => {
    const response = typedSseResponse(events, failingText(), { errorSchema });
    expect(await response.text()).toContain('"message":"the event stream failed"');
  });

  it("dispatches the error event through an endpoint", async () => {
    const ep = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: sse(events, { error: errorSchema }),
        path: "/events",
      },
      async function* gen() {
        yield { data: 1, event: "tick" };
        throw new Error("endpoint boom");
      },
    );
    const call = caller([entryOf(ep)], {});
    const response = await call("/events");
    expect(await response.text()).toContain('"message":"the event stream failed"');
  });
});

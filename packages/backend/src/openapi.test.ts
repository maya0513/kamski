import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, generateOpenApi, multipart, raw, type Endpoint } from "./index.ts";
import { makeSchema, v } from "@kamski-js/validation";
import { schemaToJsonSchema } from "./build/openapi.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

const restSegments = v.array(v.string());

describe("schemaToJsonSchema", () => {
  it("keeps prototype-named object properties", () => {
    const schema = v.object(Object.fromEntries([["__proto__", v.string()]])),
      json = schemaToJsonSchema(schema),
      properties = json.properties as Record<string, unknown>;
    expect(Object.hasOwn(properties, "__proto__")).toBe(true);
    expect(properties["__proto__"]).toEqual({ type: "string" });
  });
  it("converts the primitive kinds with their options", () => {
    const constrained = v.string({ maxLength: 5, minLength: 2, pattern: /^a+$/u });
    expect(schemaToJsonSchema(constrained)).toEqual({
      maxLength: 5,
      minLength: 2,
      pattern: "^a+$",
      type: "string",
    });
    expect(schemaToJsonSchema(v.string())).toEqual({ type: "string" });
    expect(schemaToJsonSchema(v.email())).toEqual({
      format: "email",
      maxLength: 254,
      type: "string",
    });
    expect(schemaToJsonSchema(v.date())).toEqual({
      format: "date",
      maxLength: 10,
      type: "string",
    });
    const ranged = v.number({ int: true, max: 10, min: 1 });
    expect(schemaToJsonSchema(ranged)).toEqual({
      maximum: 10,
      minimum: 1,
      type: "integer",
    });
    expect(schemaToJsonSchema(v.number())).toEqual({ type: "number" });
    expect(schemaToJsonSchema(v.boolean())).toEqual({ type: "boolean" });
    expect(schemaToJsonSchema(v.null())).toEqual({ type: "null" });
    expect(schemaToJsonSchema(v.literal("ok"))).toEqual({ const: "ok" });
    expect(schemaToJsonSchema(v.file({ maxSize: 100, types: ["text/plain"] }))).toEqual({
      description: "File, at most 100 bytes; accepted types: text/plain.",
      format: "binary",
      type: "string",
    });
    expect(schemaToJsonSchema(v.file())).toEqual({ format: "binary", type: "string" });
    expect(
      schemaToJsonSchema(
        makeSchema(() => ({ ok: false, issues: [] }), { kind: "file", types: [] }),
      ),
    ).toEqual({
      format: "binary",
      type: "string",
    });
    const referenceSchema = makeSchema<string>(
      (value) =>
        typeof value === "string"
          ? { ok: true, value }
          : {
              ok: false,
              issues: [{ path: [], code: "not_a_string", message: "must be a string" }],
            },
      { kind: "reference", collection: "authors" },
    );
    expect(schemaToJsonSchema(referenceSchema)).toEqual({
      description: 'Reference to an entry of the "authors" collection.',
      type: "string",
    });
  });

  it("converts coerce.number with its constraints", () => {
    expect(schemaToJsonSchema(v.coerce.number({ int: true, max: 10, min: 1 }))).toEqual({
      maximum: 10,
      minimum: 1,
      type: "integer",
    });
    expect(schemaToJsonSchema(v.coerce.number())).toEqual({ type: "number" });
    expect(schemaToJsonSchema(v.coerce.number({ min: 0 }))).toStrictEqual({
      minimum: 0,
      type: "number",
    });
  });

  it("converts coerce.boolean to a boolean schema", () => {
    expect(schemaToJsonSchema(v.coerce.boolean())).toEqual({ type: "boolean" });
  });

  it("omits the unset bound entirely for one-sided number ranges", () => {
    expect(schemaToJsonSchema(v.number({ min: 1 }))).toStrictEqual({
      minimum: 1,
      type: "number",
    });
    expect(schemaToJsonSchema(v.number({ max: 5 }))).toStrictEqual({
      maximum: 5,
      type: "number",
    });
  });

  it("omits unset string options entirely", () => {
    expect(schemaToJsonSchema(v.string())).toStrictEqual({ type: "string" });
  });
});

describe("schemaToJsonSchema composites", () => {
  it("converts composite kinds and derives required keys from optionality", () => {
    const numbers = v.array(v.number());
    expect(schemaToJsonSchema(numbers)).toEqual({
      items: { type: "number" },
      type: "array",
    });
    const userSchema = v.object({
      id: v.coerce.number(),
      name: v.string(),
      nick: v.optional(v.string()),
    });
    expect(schemaToJsonSchema(userSchema)).toEqual({
      properties: {
        id: { type: "number" },
        name: { type: "string" },
        nick: { type: "string" },
      },
      required: ["id", "name"],
      type: "object",
    });
    const allOptional = v.object({ only: v.optional(v.boolean()) });
    expect(schemaToJsonSchema(allOptional)).toEqual({
      properties: { only: { type: "boolean" } },
      type: "object",
    });
    const either = v.union([v.literal("a"), v.number()]);
    expect(schemaToJsonSchema(either)).toEqual({
      anyOf: [{ const: "a" }, { type: "number" }],
    });
    const maybeText = v.optional(v.string());
    expect(schemaToJsonSchema(maybeText)).toEqual({ type: "string" });
  });

  it("throws for a schema without a description instead of dropping it", () => {
    const bare = makeSchema((value) => ({ ok: true, value }));
    expect(bare.description).toBeUndefined();
    expect(() => schemaToJsonSchema(bare)).toThrow(
      "OpenAPI generation declares the schema without a description",
    );
    const wrapped = v.object({ bare });
    expect(wrapped.description).toBeUndefined();
    expect(() => schemaToJsonSchema(wrapped)).toThrow(
      "OpenAPI generation declares the schema without a description",
    );
    const unioned = v.union([v.string(), bare]);
    expect(unioned.description).toBeUndefined();
    expect(() => schemaToJsonSchema(unioned)).toThrow(
      "OpenAPI generation declares the schema without a description",
    );
    expect(v.optional(bare).description).toBeUndefined();
    expect(v.array(bare).description).toBeUndefined();
  });
});

const userParams = v.object({ id: v.coerce.number() });
const userQuery = v.object({
  limit: v.coerce.number({ int: true }),
  verbose: v.optional(v.literal("1")),
});

const getUser = defineEndpoint(
  {
    auth: "public",
    input: {
      params: userParams,
      query: userQuery,
    },
    method: "GET",
    output: v.object({ name: v.string() }),
    path: "/users/[id]",
  },
  async (): Promise<{ name: string }> => ({ name: "Ada" }),
);

const uploadBody = multipart(v.object({ caption: v.string(), photo: v.file({ maxSize: 1000 }) }));

const upload = defineEndpoint(
  {
    auth: "public",
    input: {
      body: uploadBody,
    },
    invalidates: [],
    method: "POST",
    output: v.object({ saved: v.boolean() }),
    path: "/upload",
  },
  async (): Promise<{ saved: boolean }> => ({ saved: true }),
);

const echoJson = defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string() }) },
    invalidates: [],
    method: "POST",
    output: v.object({ echoed: v.string() }),
    path: "/echo",
  },
  async (): Promise<{ echoed: string }> => ({ echoed: "x" }),
);

describe("generateOpenApi", () => {
  it("writes a rest segment as one array path parameter", () => {
    const files = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ path: restSegments }) },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/files/[...path]",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const doc = generateOpenApi([entryOf(files)], { title: "T", version: "0" }) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    expect(Object.keys(doc.paths)).toEqual(["/files/{path}"]);
    expect(doc.paths["/files/{path}"]?.get?.parameters).toEqual([
      {
        description:
          'Rest parameter: the value is the array of remaining path segments, written in the path as the segments joined by "/" with each segment percent-encoded. An empty array omits the segment entirely; the parameter stays required in this document because the declaration always supplies it.',
        in: "path",
        name: "path",
        required: true,
        schema: { items: { type: "string" }, type: "array" },
        "x-kamski-rest": true,
      },
    ]);
  });

  it("builds an OpenAPI 3.1 document from the route table", () => {
    const doc = generateOpenApi([entryOf(getUser), entryOf(upload), entryOf(echoJson)], {
      title: "Test API",
      version: "1.2.3",
    }) as {
      info: unknown;
      openapi: string;
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info).toEqual({ title: "Test API", version: "1.2.3" });
    const user = doc.paths["/users/{id}"]?.get as Record<string, unknown>;
    expect(user.parameters).toEqual([
      { in: "path", name: "id", required: true, schema: { type: "number" } },
      { in: "query", name: "limit", required: true, schema: { type: "integer" } },
      { in: "query", name: "verbose", required: false, schema: { const: "1" } },
    ]);
    const responses = user.responses as Record<string, Record<string, unknown>>;
    const okContent = responses["200"]?.content as Record<string, { schema: unknown }>;
    expect(okContent["application/json"]?.schema).toEqual({
      properties: { name: { type: "string" } },
      required: ["name"],
      type: "object",
    });
    const badContent = responses["400"]?.content as Record<string, { schema: unknown }>;
    const badSchema = badContent["application/json"]?.schema;
    expect(badSchema).toMatchObject({
      properties: { error: { const: "validation_failed" } },
    });
    const uploadOp = doc.paths["/upload"]?.post as Record<string, unknown>;
    const uploadRequestBody = uploadOp.requestBody as {
      content: Record<string, { schema: unknown }>;
      required: boolean;
    };
    expect(uploadRequestBody.required).toBe(true);
    expect(uploadRequestBody.content["multipart/form-data"]?.schema).toEqual({
      properties: {
        caption: { type: "string" },
        photo: {
          description: "File, at most 1000 bytes.",
          format: "binary",
          type: "string",
        },
      },
      required: ["caption", "photo"],
      type: "object",
    });
    const echoOp = doc.paths["/echo"]?.post as Record<string, unknown>;
    const echoBody = echoOp.requestBody as { content: Record<string, { schema: unknown }> };
    expect(echoBody.content["application/json"]?.schema).toEqual({
      properties: { text: { type: "string" } },
      required: ["text"],
      type: "object",
    });
  });
});

describe("generateOpenApi operations", () => {
  it("omits parameters and requestBody when the endpoint declares no input", () => {
    const doc = generateOpenApi([entryOf(getUser)], { title: "T", version: "0" }) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const health = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/health" },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const withHealth = generateOpenApi([entryOf(health)], { title: "T", version: "0" }) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const op = withHealth.paths["/health"]?.get as Record<string, unknown>;
    expect(op).not.toHaveProperty("parameters");
    expect(op).not.toHaveProperty("requestBody");
    expect(doc.paths["/users/{id}"]).toBeDefined();
  });

  it("throws when a params schema carries no description", () => {
    const bare = makeSchema((value) => ({ ok: true, value }));
    const declared = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({}) },
        method: "GET",
        output: v.object({}),
        path: "/bare",
      },
      async (): Promise<Record<string, never>> => ({}),
    );
    const weird: Endpoint = { ...declared, input: { params: bare } };
    expect(() => generateOpenApi([entryOf(weird)], { title: "T", version: "0" })).toThrow(
      "endpoint GET /bare declares its params schema without a description",
    );
    const weirdQuery: Endpoint = { ...declared, input: { query: bare } };
    expect(() => generateOpenApi([entryOf(weirdQuery)], { title: "T", version: "0" })).toThrow(
      "endpoint GET /bare declares its query schema without a description",
    );
  });

  it("merges operations that share a path across methods", () => {
    const create = defineEndpoint(
      {
        auth: "public",
        input: {
          body: v.object({ name: v.string() }),
          params: v.object({ id: v.string() }),
        },
        invalidates: [],
        method: "POST",
        output: v.object({ name: v.string() }),
        path: "/users/[id]",
      },
      async (): Promise<{ name: string }> => ({ name: "Ada" }),
    );
    const doc = generateOpenApi([entryOf(getUser), entryOf(create)], {
      title: "T",
      version: "0",
    }) as { paths: Record<string, Record<string, unknown>> };
    const item = doc.paths["/users/{id}"];
    expect(Object.keys(item ?? {}).toSorted()).toEqual(["get", "post"]);
  });

  it("throws when a params schema is not an object schema", () => {
    const weird = defineEndpoint(
      {
        auth: "public",
        input: { params: v.string() },
        method: "GET",
        output: v.object({}),
        path: "/weird",
      },
      async (): Promise<Record<string, never>> => ({}),
    );
    expect(() => generateOpenApi([entryOf(weird)], { title: "T", version: "0" })).toThrow(
      "endpoint GET /weird must declare an object schema for path parameters",
    );
  });
});

describe("generateOpenApi raw outputs", () => {
  it("describes a raw output with its media type and no JSON schema", () => {
    const feed = defineEndpoint(
      { auth: "public", method: "GET", output: raw("text/event-stream"), path: "/feed" },
      async (): Promise<Response> => new Response(""),
    );
    const doc = generateOpenApi([entryOf(feed)], { title: "T", version: "0" }) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const operation = doc.paths["/feed"]?.get as Record<string, unknown>;
    const responses = operation.responses as Record<string, Record<string, unknown>>;
    const ok = responses["200"] as { content: Record<string, unknown>; description: string };
    expect(ok.description).toBe("OK");
    expect(Object.keys(ok.content)).toEqual(["text/event-stream"]);
    expect(ok.content["text/event-stream"]).toEqual({});
    expect(Object.keys(responses)).toEqual(["200", "404", "500"]);
  });
});

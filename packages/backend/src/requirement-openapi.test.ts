import { describe, expect, it } from "vite-plus/test";
import {
  defineEndpoint,
  generateOpenApi,
  multipart,
  raw,
  defineRequirement,
  routeEntries,
} from "./index.ts";
import { makeSchema, v } from "@kamski-js/validation";
import { declaredFileBytes } from "./internal.ts";
import { expectPlainError } from "../../../scripts/test-helpers/declaration-errors.ts";

const okOutput = v.object({ ok: v.boolean() });

function badRequirement(openapi: Record<string, unknown>) {
  return defineRequirement("bad", async () => ({ ok: true as const, value: 1 }), {
    openapi,
  } as never);
}

function declareBad(req: ReturnType<typeof badRequirement>): () => unknown {
  return () =>
    defineEndpoint(
      { auth: { requires: [req] }, method: "GET", output: okOutput, path: "/bad" },
      async () => ({ ok: true }),
    );
}

describe("requirement OpenAPI declarations", () => {
  const guard = defineRequirement("api-key", async () => ({ ok: true as const, value: "key" }), {
    openapi: {
      description: "Requires the API key header.",
      headerParameter: { name: "x-trace", required: false },
      responses: { 401: v.object({ error: v.literal("unauthorized") }) },
      securityScheme: {
        name: "apiKey",
        scheme: { in: "header", name: "x-api-key", type: "apiKey" },
      },
    },
  });

  it("reflects schemes, headers, descriptions, names, and responses", () => {
    const ep = defineEndpoint(
      {
        auth: { requires: [guard] },
        errors: { 401: v.object({ error: v.literal("expired") }) },
        method: "GET",
        output: okOutput,
        path: "/guarded",
        status: 201,
      },
      async () => ({ ok: true }),
    );
    const doc = generateOpenApi(routeEntries([ep]), { title: "T", version: "1" }) as {
      components: { securitySchemes: Record<string, unknown> };
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    expect(doc.components.securitySchemes.apiKey).toEqual({
      in: "header",
      name: "x-api-key",
      type: "apiKey",
    });
    const operation = doc.paths["/guarded"]?.get ?? {};
    expect(operation.security).toEqual([{ apiKey: [] }]);
    expect(operation.description).toBe("Requires the API key header.");
    expect(operation["x-kamski-requirements"]).toEqual([
      { description: "Requires the API key header.", name: "api-key" },
    ]);
    expect(operation.parameters).toEqual([
      { in: "header", name: "x-trace", required: false, schema: { type: "string" } },
    ]);
    const responses = operation.responses as Record<string, Record<string, unknown>>;
    expect(Object.keys(responses)).toContain("201");
    const unauthorized = responses["401"] as {
      content: Record<string, { schema: unknown }>;
      description: string;
    };
    expect(unauthorized.description).toBe("Unauthorized");
    expect(unauthorized.content["application/json"]?.schema).toHaveProperty("anyOf");
  });

  it("names requirements without OpenAPI options and dedupes identical schemes", () => {
    const plain = defineRequirement("plain", async () => ({ ok: true as const, value: 1 }));
    const again = defineRequirement("api-key-2", async () => ({ ok: true as const, value: 2 }), {
      openapi: {
        securityScheme: {
          name: "apiKey",
          scheme: { in: "header", name: "x-api-key", type: "apiKey" },
        },
      },
    });
    const ep = defineEndpoint(
      {
        auth: { requires: [plain, guard, again] },
        method: "GET",
        output: okOutput,
        path: "/both",
      },
      async () => ({ ok: true }),
    );
    const doc = generateOpenApi(routeEntries([ep]), { title: "T", version: "1" }) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const operation = doc.paths["/both"]?.get ?? {};
    expect(operation["x-kamski-requirements"]).toEqual([
      { name: "plain" },
      { description: "Requires the API key header.", name: "api-key" },
      { name: "api-key-2" },
    ]);
    expect(operation.security).toEqual([{ apiKey: [] }]);
  });

  it("rejects conflicting redefinitions of one scheme name", () => {
    const conflict = defineRequirement("other", async () => ({ ok: true as const, value: 1 }), {
      openapi: {
        securityScheme: { name: "apiKey", scheme: { scheme: "bearer", type: "http" } },
      },
    });
    const ep = defineEndpoint(
      {
        auth: { requires: [guard, conflict] },
        method: "GET",
        output: okOutput,
        path: "/conflict",
      },
      async () => ({ ok: true }),
    );
    expect(() => generateOpenApi(routeEntries([ep]), { title: "T", version: "1" })).toThrow();
  });

  it("validates requirement OpenAPI declarations at endpoint declaration", () => {
    const bad = badRequirement;
    const declare = declareBad;
    expect(declare(bad({ description: "" }))).toThrow("non-empty string");
    expect(declare(bad({ securityScheme: { name: "1bad", scheme: { type: "apiKey" } } }))).toThrow(
      "scheme name shape",
    );
    expect(declare(bad({ securityScheme: { name: "ok", scheme: {} } }))).toThrow("without a type");
    expect(declare(bad({ securityScheme: { name: "ok", scheme: null } }))).toThrow(
      "without a type",
    );
    expect(declare(bad({ headerParameter: { name: "bad name" } }))).toThrow("invalid name");
    const badResponses = bad({ responses: { 200: v.object({}) } });
    expect(declare(badResponses)).toThrow("300 to 599");
  });
});

describe("routeEntries helper", () => {
  it("sorts static before param and detects duplicates", () => {
    const param = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ id: v.string() }) },
        method: "GET",
        output: okOutput,
        path: "/things/[id]",
      },
      async () => ({ ok: true }),
    );
    const statik = defineEndpoint(
      { auth: "public", method: "POST", invalidates: [], output: okOutput, path: "/things/new" },
      async () => ({ ok: true }),
    );
    const entries = routeEntries([param, statik]);
    expect(entries.map((entry) => `${entry.method} ${entry.path}`)).toEqual([
      "POST /things/new",
      "GET /things/[id]",
    ]);
    expect(entries[0]?.auth).toBe("public");
    expect(() => routeEntries([statik, statik])).toThrow();
  });
});

describe("v.array count constraints", () => {
  it("validates bounds and describes them", () => {
    const schema = v.array(v.string(), { maxLength: 2, minLength: 1 });
    expect(schema.run(["a"]).ok).toBe(true);
    const short = schema.run([]);
    expect(short.ok).toBe(false);
    if (!short.ok) {
      expect(short.issues[0]?.code).toBe("array_too_short");
    }
    const long = schema.run(["a", "b", "c"]);
    expect(long.ok).toBe(false);
    if (!long.ok) {
      expect(long.issues[0]?.code).toBe("array_too_long");
    }
    expect(schema.description).toMatchObject({ maxLength: 2, minLength: 1 });
    expectPlainError(() => v.array(v.string(), { minLength: -1 }));
    expectPlainError(() => v.array(v.string(), { maxLength: 1.5 }));
    expectPlainError(() => v.array(v.string(), { maxLength: 1, minLength: 2 }));
  });

  it("appears in OpenAPI as minItems and maxItems", () => {
    const tagsBody = v.object({ tags: v.array(v.string(), { maxLength: 3, minLength: 1 }) });
    const ep = defineEndpoint(
      {
        auth: "public",
        input: { body: tagsBody },
        invalidates: [],
        method: "POST",
        output: okOutput,
        path: "/tags",
      },
      async () => ({ ok: true }),
    );
    const generated = generateOpenApi(routeEntries([ep]), { title: "T", version: "1" });
    const doc = JSON.stringify(generated);
    expect(doc).toContain('"minItems":1');
    expect(doc).toContain('"maxItems":3');
  });
});

describe("declaredFileBytes", () => {
  it("computes worst-case declared file bytes", () => {
    expect(declaredFileBytes(undefined)).toBe(0);
    const nameBody = v.object({ name: v.string() });
    expect(declaredFileBytes(nameBody)).toBe(0);
    const photoBody = v.object({ photo: v.file({ maxSize: 100 }) });
    expect(declaredFileBytes(photoBody)).toBe(100);
    const unboundedPhoto = v.object({ photo: v.file() });
    expect(declaredFileBytes(unboundedPhoto)).toBeNull();
    const batchPhotos = v.array(v.file({ maxSize: 50 }), { maxLength: 4 });
    const batchThumb = v.optional(v.file({ maxSize: 10 }));
    const batchBody = multipart(
      v.object({
        photos: batchPhotos,
        thumb: batchThumb,
      }),
    );
    expect(declaredFileBytes(batchBody)).toBe(210);
    const unboundedPhotos = v.array(v.file({ maxSize: 50 }));
    const unboundedArray = v.object({ photos: unboundedPhotos });
    expect(declaredFileBytes(unboundedArray)).toBeNull();
    const namesBody = v.object({ names: v.array(v.string()) });
    expect(declaredFileBytes(namesBody)).toBe(0);
    const unionBody = v.union([
      v.object({ a: v.file({ maxSize: 30 }) }),
      v.object({ b: v.string() }),
    ]);
    expect(declaredFileBytes(unionBody)).toBe(30);
    expect(
      declaredFileBytes(
        makeSchema(() => ({ ok: false, issues: [] }), { kind: "union", options: [] }),
      ),
    ).toBeNull();
    const unboundedUnion = v.union([v.object({ a: v.file() }), v.object({ b: v.string() })]);
    expect(declaredFileBytes(unboundedUnion)).toBeNull();
    expect(declaredFileBytes(makeSchema(() => ({ ok: true, value: null })))).toBeNull();
  });
});

describe("OpenAPI declared response rendering", () => {
  it("renders raw error content, fallback descriptions, and default-required headers", () => {
    const headerReq = defineRequirement("trace", async () => ({ ok: true as const, value: 1 }), {
      openapi: { headerParameter: { name: "x-trace-id" } },
    });
    const ep = defineEndpoint(
      {
        auth: { requires: [headerReq] },
        errors: {
          404: raw("image/svg+xml"),
          418: v.object({ error: v.literal("teapot") }),
        },
        method: "GET",
        output: okOutput,
        path: "/render",
      },
      async () => ({ ok: true }),
    );
    const doc = generateOpenApi(routeEntries([ep]), { title: "T", version: "1" }) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const operation = doc.paths["/render"]?.get ?? {};
    expect(operation.parameters).toEqual([
      { in: "header", name: "x-trace-id", required: true, schema: { type: "string" } },
    ]);
    const responses = operation.responses as Record<string, Record<string, unknown>>;
    expect(responses["418"]?.description).toBe("Status 418");
    const notFound = responses["404"] as { content: Record<string, unknown> };
    expect(notFound.content["image/svg+xml"]).toEqual({});
  });
});

import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineEndpoint, generateOpenApi, noContent } from "./index.ts";
import { responsesFromParts } from "./build/openapi-access.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

function declare(extra: Record<string, unknown>) {
  return defineEndpoint(
    {
      auth: "public",
      invalidates: [],
      method: "DELETE",
      output: noContent(),
      path: "/things/[id]",
      input: { params: v.object({ id: v.string() }) },
      ...extra,
    } as never,
    (async () => undefined) as never,
  );
}

describe("noContent OpenAPI", () => {
  it("documents 204 and HEAD 200 without content, with declared headers", () => {
    const deleted = declare({ responseHeaders: { etag: { required: true } } });
    const head = declare({
      method: "HEAD",
      path: "/things/[id]/head",
      responseHeaders: { etag: { required: true } },
    });
    const plain = declare({ path: "/plain/[id]" });
    const doc = generateOpenApi([entryOf(deleted), entryOf(head), entryOf(plain)], {
      title: "T",
      version: "0",
    }) as {
      paths: Record<string, Record<string, { responses: Record<string, Record<string, unknown>> }>>;
    };
    expect(doc.paths["/things/{id}"]?.delete?.responses["204"]).toEqual({
      description: "No content",
      headers: { etag: { required: true, schema: { type: "string" } } },
    });
    expect(doc.paths["/things/{id}/head"]?.head?.responses["200"]).toEqual({
      description: "OK",
      headers: { etag: { required: true, schema: { type: "string" } } },
    });
    expect(doc.paths["/plain/{id}"]?.delete?.responses["204"]).toEqual({
      description: "No content",
    });
  });

  it("merges content-less parts without inventing content", () => {
    const responses = responsesFromParts(
      new Map([
        [
          204,
          [
            { description: "No content" },
            {
              description: "No content",
              headers: { etag: { required: true, schema: { type: "string" } } },
            },
          ],
        ],
        [
          200,
          [
            { description: "OK" },
            { contentType: "application/json", description: "OK", schema: { type: "object" } },
          ],
        ],
      ]),
    );
    expect(responses["204"]).toEqual({
      description: "No content",
      headers: { etag: { required: false, schema: { type: "string" } } },
    });
    expect(responses["200"]).toEqual({
      content: { "application/json": { schema: { type: "object" } } },
      description: "OK",
    });
  });
});

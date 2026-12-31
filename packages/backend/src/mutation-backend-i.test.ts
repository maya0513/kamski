import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";

import { bodyMediaTypeAccepted, readBodyBytes } from "./endpoints/body.ts";
import { assertCorsDeclaration } from "./endpoints/cors-declaration.ts";
import { assertDeclaration } from "./endpoints/endpoint-declaration.ts";
import { endpointDeclaration } from "./endpoints/introspection.ts";
import { defineEndpoint, raw } from "./index.ts";

const schema = v.object({ ok: v.boolean() });

describe("direct declaration helpers", () => {
  it("rejects a nested list as a raw content type", () => {
    expect(() => raw([["text/plain"]] as never)).toThrow(
      "raw content type must be a media type: text/plain",
    );
  });

  it("reads an empty body and accepts json media types", async () => {
    await expect(readBodyBytes(new Request("http://x/"), 1024)).resolves.toEqual({
      bytes: new Uint8Array(0),
    });
    const body = { schema } as never;
    expect(
      bodyMediaTypeAccepted(
        body,
        new Request("http://x/", { headers: { "content-type": "application/vnd.api+json" } }),
      ),
    ).toBe(true);
    expect(
      bodyMediaTypeAccepted(
        body,
        new Request("http://x/", { headers: { "content-type": "text/plain" } }),
      ),
    ).toBe(false);
    const fake = {
      arrayBuffer: async () => new TextEncoder().encode("hi").buffer,
      body: null,
      headers: new Headers(),
    };
    await expect(readBodyBytes(fake as never, 1024)).resolves.toEqual({
      bytes: new TextEncoder().encode("hi"),
    });
  });

  it("normalizes a cors declaration and a declaration head", () => {
    expect(
      assertCorsDeclaration({ origins: ["https://example.com"] }, "endpoint GET /x"),
    ).toMatchObject({ credentials: false, origins: ["https://example.com"] });
    expect(
      assertCorsDeclaration(
        { credentials: true, origins: ["https://example.com:8443"] },
        "endpoint GET /x",
      ),
    ).toMatchObject({ credentials: true, origins: ["https://example.com:8443"] });
    expect(assertDeclaration({ auth: "public", method: "GET", path: "/x" })).toMatchObject({
      method: "GET",
      path: "/x",
    });
    expect(
      assertCorsDeclaration({ origins: ["http://localhost:3000"] }, "endpoint GET /x"),
    ).toMatchObject({ origins: ["http://localhost:3000"] });
    expect(
      assertCorsDeclaration({ maxAge: 600, origins: ["https://example.org"] }, "endpoint GET /x"),
    ).toMatchObject({ maxAge: 600, origins: ["https://example.org"] });
    expect(
      assertCorsDeclaration(
        { exposeHeaders: ["x-total"], origins: ["https://example.net"] },
        "endpoint GET /x",
      ),
    ).toMatchObject({ exposeHeaders: ["x-total"], origins: ["https://example.net"] });
    expect(
      assertCorsDeclaration({ origins: ["https://sub.example.com"] }, "endpoint GET /x"),
    ).toMatchObject({ origins: ["https://sub.example.com"] });
    expect(() =>
      assertCorsDeclaration({ origins: ["https://user@example.com"] }, "endpoint GET /x"),
    ).toThrow(/serialized http or https origin/u);
  });

  it("declares an error without headers as null headers", () => {
    const endpoint = {
      access: { kind: "public" },
      errors: { 400: { schema } },
      method: "GET",
      output: schema,
      path: "/x",
    };
    expect(endpointDeclaration(endpoint as never).errors).toEqual([
      { description: expect.anything(), headers: null, status: 400 },
    ]);
    const withHeaders = {
      ...endpoint,
      errors: { 400: { headers: { "x-a": { required: true } }, schema } },
    };
    expect(endpointDeclaration(withHeaders as never).errors[0]?.headers).toEqual({
      "x-a": { required: true },
    });
  });

  it("keeps undeclared error fields absent and inventories a bodyless endpoint", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        errors: {
          400: { schema },
          409: { description: "Conflict", schema },
          422: { headers: { "x-a": "A" }, schema },
        },
        method: "GET",
        output: schema,
        path: "/x",
      },
      async () => ({ ok: true }),
    );
    expect(Object.keys(endpoint.errors[400] ?? {})).toEqual(["schema"]);
    expect(Object.keys(endpoint.errors[409] ?? {})).toEqual(["description", "schema"]);
    expect(Object.keys(endpoint.errors[422] ?? {})).toEqual(["headers", "schema"]);
    expect(endpointDeclaration(endpoint).body).toEqual({ description: null, kind: "none" });
    const forged = {
      ...endpoint,
      responseHeaders: { "x-a": { description: undefined, extra: () => 1, required: true } },
    } as never;
    expect(endpointDeclaration(forged).responseHeaders).toEqual({ "x-a": { required: true } });
  });
});

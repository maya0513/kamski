import { describe, expect, it } from "vite-plus/test";
import { defineCacheTag } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import { csv, defineEndpoint, endpointDeclaration, noContent, socket, sse } from "./index.ts";

const booksTag = defineCacheTag("books");
const bookTag = defineCacheTag("book:{slug}");
const output = v.object({ slug: v.string() });

async function* ticks(): AsyncIterable<{ data: { at: number }; event: "tick" }> {
  yield { data: { at: 1 }, event: "tick" };
}

describe("invalidates declaration", () => {
  it("requires an explicit declaration on state-changing methods", () => {
    expect(() =>
      defineEndpoint({ auth: "public", method: "POST", output, path: "/books" } as never, () => ({
        slug: "dune",
      })),
    ).toThrow(
      "endpoint POST /books must declare invalidates: declare invalidates: [] when the endpoint invalidates no page cache, or list the cache tags it invalidates",
    );
    for (const method of ["DELETE", "PATCH", "PUT"] as const) {
      expect(() =>
        defineEndpoint({ auth: "public", method, output, path: "/books" } as never, () => ({
          slug: "dune",
        })),
      ).toThrow("must declare invalidates");
    }
    const empty = defineEndpoint(
      { auth: "public", invalidates: [], method: "POST", output, path: "/books" },
      () => ({ slug: "dune" }),
    );
    expect(empty.invalidates).toEqual([]);
    expect(Object.isFrozen(empty.invalidates)).toBe(true);
    expect(endpointDeclaration(empty).invalidates).toEqual({ kind: "none", templates: [] });
  });

  it("keeps safe methods free of invalidation", () => {
    const read = defineEndpoint({ auth: "public", method: "GET", output, path: "/books" }, () => ({
      slug: "dune",
    }));
    expect(read.invalidates).toEqual([]);
    const explicit = defineEndpoint(
      { auth: "public", invalidates: [], method: "GET", output, path: "/books" },
      () => ({ slug: "dune" }),
    );
    expect(explicit.invalidates).toEqual([]);
    expect(() =>
      defineEndpoint(
        { auth: "public", invalidates: [booksTag], method: "GET", output, path: "/books" } as never,
        () => ({ slug: "dune" }),
      ),
    ).toThrow("declares invalidates on a safe method");
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          invalidates: () => [booksTag],
          method: "HEAD",
          output: noContent(),
          path: "/books",
        } as never,
        async () => undefined,
      ),
    ).toThrow("declares invalidates on a safe method");
  });
});

describe("invalidates declaration forms", () => {
  it("accepts static typed references and dynamic functions only", () => {
    const declared = [booksTag, bookTag.for({ slug: "dune" })];
    const endpoint = defineEndpoint(
      { auth: "public", invalidates: declared, method: "POST", output, path: "/books" },
      () => ({ slug: "dune" }),
    );
    expect(endpoint.invalidates).toEqual(declared);
    expect(endpoint.invalidates).not.toBe(declared);
    expect(Object.isFrozen(endpoint.invalidates)).toBe(true);
    expect(endpointDeclaration(endpoint).invalidates).toEqual({
      kind: "static",
      templates: ["books", "book:{slug}"],
    });
    const duplicated = defineEndpoint(
      { auth: "public", invalidates: [booksTag, booksTag], method: "POST", output, path: "/books" },
      () => ({ slug: "dune" }),
    );
    expect(endpointDeclaration(duplicated).invalidates).toEqual({
      kind: "static",
      templates: ["books"],
    });
    const dynamic = defineEndpoint(
      {
        auth: "public",
        invalidates: ({ result }) => [bookTag.for({ slug: result.slug })],
        method: "POST",
        output,
        path: "/books",
      },
      () => ({ slug: "dune" }),
    );
    expect(endpointDeclaration(dynamic).invalidates).toEqual({ kind: "dynamic", templates: [] });
    expect(() =>
      defineEndpoint(
        { auth: "public", invalidates: ["books"], method: "POST", output, path: "/books" } as never,
        () => ({ slug: "dune" }),
      ),
    ).toThrow("must list cache tags declared with defineCacheTag(), not string tags");
    expect(() =>
      defineEndpoint(
        { auth: "public", invalidates: [bookTag], method: "POST", output, path: "/books" },
        () => ({ slug: "dune" }),
      ),
    ).toThrow("lists the cache tag book:{slug} without values");
    expect(() =>
      defineEndpoint(
        { auth: "public", invalidates: "books", method: "POST", output, path: "/books" } as never,
        () => ({ slug: "dune" }),
      ),
    ).toThrow(TypeError);
    expect(() =>
      defineEndpoint(
        { auth: "public", invalidates: "books", method: "POST", output, path: "/books" } as never,
        () => ({ slug: "dune" }),
      ),
    ).toThrow("declares invalidates outside an array or a function");
  });

  it("refuses invalidation beside a csv output", () => {
    const tick = v.object({ at: v.number() });
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          invalidates: () => [booksTag],
          method: "POST",
          output: csv<{ slug: string }>([{ name: "slug", value: (row) => row.slug }]),
          path: "/export",
        } as never,
        () => [{ slug: "dune" }],
      ),
    ).toThrow("declares invalidates beside a csv output");
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          invalidates: [booksTag],
          method: "POST",
          output: csv<{ slug: string }>([{ name: "slug", value: (row) => row.slug }]),
          path: "/export",
        } as never,
        () => [{ slug: "dune" }],
      ),
    ).toThrow("declares invalidates beside a csv output");
    const streamed = defineEndpoint(
      {
        auth: "public",
        invalidates: [],
        method: "GET",
        output: sse({ tick }),
        path: "/stream",
      },
      ticks,
    );
    expect(streamed.invalidates).toEqual([]);
    const socketed = defineEndpoint(
      {
        auth: "public",
        invalidates: [],
        method: "GET",
        output: socket({ receive: tick, send: tick }),
        path: "/socket",
      },
      async () => undefined,
    );
    expect(socketed.invalidates).toEqual([]);
  });
});

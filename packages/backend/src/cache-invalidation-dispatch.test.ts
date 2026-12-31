import { describe, expect, it } from "vite-plus/test";
import { defineCacheTag } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import {
  createDispatcher,
  defineEndpoint,
  dispatchRequest,
  json,
  noContent,
  raw,
  withResponse,
  type Endpoint,
} from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { invalidateAfterSuccess } from "./endpoints/cache-invalidation.ts";

const booksTag = defineCacheTag("books");
const bookTag = defineCacheTag("book:{slug}");
const output = v.object({ slug: v.string() });

function post(path: string, body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    method: "POST",
  });
}

describe("declared cache invalidation at dispatch", () => {
  it("invalidates static tags after success and before the response", async () => {
    const order: string[] = [];
    const endpoint = defineEndpoint(
      {
        auth: "public",
        invalidates: [booksTag, bookTag.for({ slug: "dune" })],
        method: "POST",
        output,
        path: "/books",
      },
      () => {
        order.push("handler");
        return { slug: "dune" };
      },
    );
    const dispatch = createDispatcher(
      [entryOf(endpoint)],
      {},
      {
        invalidateCache: async (tags) => {
          await Promise.resolve();
          order.push(`invalidate ${tags.join(",")}`);
        },
      },
    );
    const response = await dispatch(post("/books"));
    order.push("response");
    expect(response.status).toBe(200);
    expect(order).toEqual(["handler", "invalidate books,book:dune", "response"]);
  });
  it("derives dynamic targets from input and result", async () => {
    const seen: string[][] = [];
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ slug: v.string() }) },
        invalidates: async ({ input, result }) => [
          booksTag,
          bookTag.for({ slug: input.body.slug }),
          bookTag.for({ slug: result.slug }),
        ],
        method: "POST",
        output,
        path: "/books",
      },
      (input) => ({ slug: `${input.body.slug}-2` }),
    );
    const dispatch = createDispatcher(
      [entryOf(endpoint)],
      {},
      {
        invalidateCache: async (tags) => {
          seen.push([...tags]);
        },
      },
    );
    expect((await dispatch(post("/books", { slug: "dune" }))).status).toBe(200);
    expect(seen).toEqual([["books", "book:dune", "book:dune-2"]]);
  });
  it("does not invalidate on declared errors, handler failures, or invalid results", async () => {
    let invalidations = 0;
    const invalidateCache = async (): Promise<void> => {
      invalidations += 1;
    };
    const declared = defineEndpoint(
      {
        auth: "public",
        errors: { 409: v.object({ error: v.literal("taken") }) },
        invalidates: [booksTag],
        method: "POST",
        output,
        path: "/declared",
      },
      () => json(409, { error: "taken" }),
    );
    const failing = defineEndpoint(
      { auth: "public", invalidates: [booksTag], method: "POST", output, path: "/failing" },
      () => {
        throw new Error("boom");
      },
    );
    const invalid = defineEndpoint(
      { auth: "public", invalidates: [booksTag], method: "POST", output, path: "/invalid" },
      () => ({ slug: 42 }) as never,
    );
    const dispatch = createDispatcher(
      [entryOf(declared), entryOf(failing), entryOf(invalid)],
      {},
      { invalidateCache },
    );
    expect((await dispatch(post("/declared"))).status).toBe(409);
    expect((await dispatch(post("/failing"))).status).toBe(500);
    expect((await dispatch(post("/invalid"))).status).toBe(500);
    expect(invalidations).toBe(0);
  });
  it("invalidates after a redirect answer but not after a declared redirect error", async () => {
    const seen: string[][] = [];
    const redirecting = defineEndpoint(
      { auth: "public", invalidates: [booksTag], method: "POST", output, path: "/redirect" },
      () => new Response(null, { headers: { location: "/books" }, status: 303 }),
    );
    const declared = defineEndpoint(
      {
        auth: "public",
        errors: { 302: v.object({ error: v.literal("elsewhere") }) },
        invalidates: [booksTag],
        method: "POST",
        output,
        path: "/declared-redirect",
      },
      () => json(302, { error: "elsewhere" }),
    );
    const dispatch = createDispatcher(
      [entryOf(redirecting), entryOf(declared)],
      {},
      {
        invalidateCache: async (tags) => {
          seen.push([...tags]);
        },
      },
    );
    expect((await dispatch(post("/redirect"))).status).toBe(303);
    expect((await dispatch(post("/declared-redirect"))).status).toBe(302);
    expect(seen).toEqual([["books"]]);
  });
});
describe("declared cache invalidation success answers", () => {
  it("invalidates only for a redirect answer that carries a location and no declared-error mark", async () => {
    const seen: string[][] = [];
    const endpoint = {
      invalidates: [booksTag],
      method: "POST",
      path: "/books",
      status: 200,
    } as never;
    const invalidateCache = async (tags: readonly string[]): Promise<void> => {
      seen.push([...tags]);
    };
    const answers = [
      new Response(null, { status: 303 }),
      new Response(null, { headers: { location: "/books" }, status: 201 }),
      new Response(null, {
        headers: { location: "/books", "x-kamski-declared-error": "1" },
        status: 303,
      }),
      new Response(null, { headers: { location: "/books" }, status: 303 }),
    ];
    await Promise.all(
      answers.map(async (response) => {
        await invalidateAfterSuccess({
          endpoint,
          input: undefined,
          invalidateCache,
          response,
          result: undefined,
        });
      }),
    );
    expect(seen).toEqual([["books"]]);
  });
});
describe("declared cache invalidation result forms", () => {
  it("hands raw, no-content, and withResponse results to the declaration", async () => {
    const results: unknown[] = [];
    const rawEndpoint = defineEndpoint(
      {
        auth: "public",
        invalidates: ({ result }) => {
          results.push(result.status);
          return [booksTag];
        },
        method: "POST",
        output: raw("text/plain"),
        path: "/raw",
      },
      () => new Response("ok", { headers: { "content-type": "text/plain" } }),
    );
    const empty = defineEndpoint(
      {
        auth: "public",
        invalidates: ({ result }) => {
          results.push(result);
          return [];
        },
        method: "POST",
        output: noContent(),
        path: "/empty",
      },
      async () => undefined,
    );
    const wrapped = defineEndpoint(
      {
        auth: "public",
        invalidates: ({ result }) => [bookTag.for({ slug: result.slug })],
        method: "POST",
        output,
        path: "/wrapped",
      },
      () => withResponse({ slug: "dune" }, { headers: {} }),
    );
    const seen: string[][] = [];
    const dispatch = createDispatcher(
      [entryOf(rawEndpoint), entryOf(empty), entryOf(wrapped)],
      {},
      {
        invalidateCache: async (tags) => {
          seen.push([...tags]);
        },
      },
    );
    expect((await dispatch(post("/raw"))).status).toBe(200);
    expect((await dispatch(post("/empty"))).status).toBe(204);
    expect((await dispatch(post("/wrapped"))).status).toBe(200);
    expect(results).toEqual([200, undefined]);
    expect(seen).toEqual([["books"], ["book:dune"]]);
  });
});
describe("declared cache invalidation failures", () => {
  it("surfaces invalidation failures as errors instead of answering success", async () => {
    const endpoint = defineEndpoint(
      { auth: "public", invalidates: [booksTag], method: "POST", output, path: "/books" },
      () => ({ slug: "dune" }),
    );
    const errors: unknown[] = [];
    const dispatch = createDispatcher(
      [entryOf(endpoint)],
      {},
      {
        hooks: {
          onError: (error) => {
            errors.push(error);
          },
        },
        invalidateCache: async () => {
          throw new Error("store down");
        },
      },
    );
    const response = await dispatch(post("/books"));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "internal_error" });
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("store down");
  });
  it("surfaces a dynamic declaration that returns no tag list", async () => {
    const notList = defineEndpoint(
      {
        auth: "public",
        invalidates: () => "books" as never,
        method: "POST",
        output,
        path: "/not-list",
      },
      () => ({ slug: "dune" }),
    );
    const stringTags = defineEndpoint(
      {
        auth: "public",
        invalidates: () => ["books"] as never,
        method: "POST",
        output,
        path: "/string-tags",
      },
      () => ({ slug: "dune" }),
    );
    const dispatch = createDispatcher(
      [entryOf(notList), entryOf(stringTags)],
      {},
      {
        invalidateCache: async () => undefined,
      },
    );
    expect((await dispatch(post("/not-list"))).status).toBe(500);
    expect((await dispatch(post("/string-tags"))).status).toBe(500);
  });
  it("refuses to bind a dispatcher without a page cache when invalidation is declared", async () => {
    const endpoint = defineEndpoint(
      { auth: "public", invalidates: [booksTag], method: "POST", output, path: "/books" },
      () => ({ slug: "dune" }),
    );
    expect(() => createDispatcher([entryOf(endpoint)], {})).toThrow(
      "endpoint POST /books declares cache invalidation but no page cache is bound",
    );
    const dynamic = defineEndpoint(
      {
        auth: "public",
        invalidates: () => [],
        method: "POST",
        output,
        path: "/dynamic",
      },
      () => ({ slug: "dune" }),
    );
    expect(() => createDispatcher([entryOf(dynamic)], {})).toThrow("no page cache is bound");
    const response = await dispatchRequest([entryOf(endpoint)], post("/books"), { ctx: {} });
    expect(response?.status).toBe(500);
    const forged = { ...endpoint, invalidates: undefined } as unknown as Endpoint;
    const forgedResponse = await dispatchRequest([entryOf(forged)], post("/books"), {
      ctx: {},
      invalidateCache: async () => undefined,
    });
    expect(forgedResponse?.status).toBe(500);
    const read = defineEndpoint({ auth: "public", method: "GET", output, path: "/books" }, () => ({
      slug: "dune",
    }));
    const forgedRead = { ...read, invalidates: undefined } as unknown as Endpoint;
    const readResponse = await dispatchRequest(
      [entryOf(forgedRead)],
      new Request("http://localhost/books"),
      { ctx: {} },
    );
    expect(readResponse?.status).toBe(200);
  });
});

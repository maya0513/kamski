import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startServer, type RuntimeServer } from "@kamski-js/frontend/node";
import { buildApp } from "./build/build.ts";
import { builtFixture, copyFixture } from "./fixture.test-helpers.ts";

describe("page params and searchParams declarations", () => {
  let server: RuntimeServer;
  let base = "";
  beforeAll(async () => {
    server = await startServer(await builtFixture("mini-page-input"), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("hands typed values to a server page and ignores undeclared search keys", async () => {
    const response = await fetch(`${base}/items/07?tag=a&tag=b&extra=1`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("item 7:1:a,b");
    const paged = await fetch(`${base}/items/7?page=2`);
    expect(await paged.text()).toContain("item 7:2:");
  });

  it("answers a path param mismatch as 404 without falling through", async () => {
    const response = await fetch(`${base}/items/nope`);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("page input not found");
    const zero = await fetch(`${base}/items/0`);
    expect(zero.status).toBe(404);
  });

  it("answers a search mismatch as 400 with issues, also on the cache path", async () => {
    const ok = await fetch(`${base}/items/7?page=3`);
    expect(ok.status).toBe(200);
    await ok.text();
    const response = await fetch(`${base}/items/7?page=two`);
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = (await response.json()) as {
      error: string;
      issues: { code: string; path: string[] }[];
    };
    expect(body.error).toBe("validation_failed");
    expect(body.issues.map((issue) => [issue.path, issue.code])).toEqual([
      [["searchParams", "page"], "not_a_number"],
    ]);
  });

  it("validates the client page shell before serving it", async () => {
    const ok = await fetch(`${base}/app/7?page=2`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("data-kamski-client-root");
    const badParam = await fetch(`${base}/app/nope`);
    expect(badParam.status).toBe(404);
    await badParam.text();
    const badSearch = await fetch(`${base}/app/7?page=two`);
    expect(badSearch.status).toBe(400);
    const body = (await badSearch.json()) as { error: string };
    expect(body.error).toBe("validation_failed");
  });

  it("serves the enumerated static page with typed params", async () => {
    const response = await fetch(`${base}/posts/2`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("post 2");
  });
});

describe("page input declaration build errors", () => {
  it("rejects a dynamic page without a params declaration", async () => {
    const app = await copyFixture("mini-page-input");
    await writeFile(
      join(app, "routes", "items", "[id].tsx"),
      [
        'import { definePage } from "@kamski-js/frontend";',
        'export const page = definePage({ render: "server" });',
        "export default function Item() { return <p>item</p>; }",
        "",
      ].join("\n"),
    );
    await expect(buildApp(app)).rejects.toThrow(
      "page /items/[id] does not declare its path parameters in params: id",
    );
  }, 60_000);

  it("rejects cache varyQuery outside the declared search fields", async () => {
    const app = await copyFixture("mini-page-input");
    await writeFile(
      join(app, "routes", "items", "[id].tsx"),
      [
        'import { definePage } from "@kamski-js/frontend";',
        'import { v } from "@kamski-js/validation";',
        "export const page = definePage({",
        '  cache: { ttlSeconds: 60, varyQuery: ["sort"] },',
        "  params: v.object({ id: v.string() }),",
        '  render: "server",',
        "  searchParams: v.object({ page: v.optional(v.string()) }),",
        "});",
        "export default function Item() { return <p>item</p>; }",
        "",
      ].join("\n"),
    );
    await expect(buildApp(app)).rejects.toThrow(
      'page /items/[id] cache varyQuery names "sort", which is not a declared searchParams field',
    );
  }, 60_000);

  it("rejects enumerated static params outside the declaration", async () => {
    const app = await copyFixture("mini-page-input");
    await writeFile(
      join(app, "routes", "posts", "[id].tsx"),
      [
        'import { definePage } from "@kamski-js/frontend";',
        'import { v } from "@kamski-js/validation";',
        "export const page = definePage({",
        '  getStaticPaths() { return [{ params: { id: "nope" } }]; },',
        "  params: v.object({ id: v.coerce.number({ int: true, min: 1 }) }),",
        '  render: "static",',
        "});",
        "export default function Post() { return <p>post</p>; }",
        "",
      ].join("\n"),
    );
    await expect(buildApp(app)).rejects.toThrow(
      "page /posts/[id] getStaticPaths params do not match its declaration for /posts/nope",
    );
  }, 60_000);
});

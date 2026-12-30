import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildApp } from "./build/build.ts";
import { startServer, type RuntimeServer } from "@kamski-js/frontend/node";
import { builtFixture, copyFixture } from "./fixture.test-helpers.ts";
import { rawRequest } from "./dev.test-helpers.ts";

describe("buildApp v0.5 fixture", () => {
  it("skips the runtime pages in the static build", async () => {
    const result = await buildApp(await copyFixture("mini-static"));
    expect(result.skipped).toContain("/live");
    expect(result.skipped).toContain("/users/[id]");
    expect(result.written).toContain("dist/index.html");
    expect(result.written.some((file) => file.startsWith("dist/live"))).toBe(false);
    expect(result.endpoints).toEqual([]);
  }, 60_000);
});

describe("runtime server", () => {
  let server: RuntimeServer;
  let app = "";
  let base = "";
  beforeAll(async () => {
    app = await builtFixture("mini-static");
    server = await startServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves ssg pages and public files from dist through middleware", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware")).toBe("applied");
    expect(await res.text()).toContain("<h1>static home</h1>");
    const robots = await fetch(`${base}/robots.txt`);
    expect(robots.status).toBe(200);
    expect(robots.headers.get("content-type")).toContain("text/plain");
    expect(await robots.text()).toBe("static robots\n");
  });

  it("renders ssr pages on demand with params and request", async () => {
    const res = await fetch(`${base}/live`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware")).toBe("applied");
    expect(await res.text()).toContain("live page /live via GET");
    const user = await fetch(`${base}/users/42`);
    expect(user.status).toBe(200);
    expect(await user.text()).toContain("user 42 via GET");
    const known = await fetch(`${base}/users/7`);
    expect(known.status).toBe(200);
    expect(await known.text()).toContain("user 7 name Ada via GET");
    const about = await fetch(`${base}/about`);
    expect(about.status).toBe(200);
    expect(await about.text()).toContain("about mini-static");
    const trailed = await fetch(`${base}/live/`, { redirect: "manual" });
    expect(trailed.status).toBe(308);
    expect(trailed.headers.get("location")).toBe("/live");
  });

  it("answers 404 through the 404 page for missing routes", async () => {
    const res = await fetch(`${base}/missing`);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("static not found");
  });

  it("answers 404 for POST to pages of both modes", async () => {
    const ssr = await fetch(`${base}/live`, { method: "POST" });
    expect(ssr.status).toBe(404);
    expect(await ssr.text()).toContain("static not found");
    const ssg = await fetch(`${base}/about`, { method: "POST" });
    expect(ssg.status).toBe(404);
    expect(await ssg.text()).toContain("static not found");
  });

  it("lets middleware short-circuit a path before routing", async () => {
    const res = await fetch(`${base}/blocked`);
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("blocked by middleware");
  });

  it("streams multi-chunk bodies and ends empty bodies cleanly", async () => {
    const chunked = await fetch(`${base}/chunked`);
    expect(chunked.status).toBe(200);
    expect(await chunked.text()).toBe("chunk-one/chunk-two");
    const blankStream = await fetch(`${base}/blank-stream`);
    expect(blankStream.status).toBe(200);
    expect(await blankStream.text()).toBe("");
    const blank = await fetch(`${base}/blank`);
    expect(blank.status).toBe(204);
    expect(await blank.text()).toBe("");
  });

  it("answers HEAD for a static page without a body", async () => {
    const res = await fetch(`${base}/`, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("accepts array-valued headers", async () => {
    const withCookies = await rawRequest(
      server.port,
      "GET /live HTTP/1.1\r\nHost: localhost\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\nConnection: close\r\n\r\n",
      300,
    );
    expect(withCookies).toContain("200");
    expect(withCookies).toContain("live page /live via GET");
  }, 15_000);

  it("answers 500 when writing the response body fails", async () => {
    const errorRes = await fetch(`${base}/fail-error`);
    expect(errorRes.status).toBe(500);
    expect(errorRes.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await errorRes.text()).toBe("internal error");
    const stringRes = await fetch(`${base}/fail-string`);
    expect(stringRes.status).toBe(500);
    expect(await stringRes.text()).toBe("internal error");
  });

  it("binds port 8080 by default and with empty options", async () => {
    const plain = await startServer(app);
    expect(plain.port).toBe(8080);
    await plain.close();
    const emptyOptions = await startServer(app, {});
    expect(emptyOptions.port).toBe(8080);
    await emptyOptions.close();
  }, 60_000);

  it("binds to the IPv4 loopback only", async () => {
    const loopbackServer = await startServer(app, { port: 0 });
    try {
      const v4 = await fetch(`http://127.0.0.1:${loopbackServer.port}/`);
      expect(v4.status).toBe(200);
      await expect(fetch(`http://[::1]:${loopbackServer.port}/`)).rejects.toThrow();
    } finally {
      await loopbackServer.close();
    }
  }, 60_000);

  it("rejects when the port is already in use", async () => {
    await expect(startServer(app, { port: server.port })).rejects.toThrow();
  }, 60_000);
});

describe("runtime server files and headers", () => {
  let server: RuntimeServer;
  let base = "";
  beforeAll(async () => {
    server = await startServer(await builtFixture("mini-static"), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves static files with the content type for their extension", async () => {
    const cases: [string, string][] = [
      ["/", "text/html; charset=utf-8"],
      ["/robots.txt", "text/plain; charset=utf-8"],
      ["/style.css", "text/css; charset=utf-8"],
      ["/data.json", "application/json"],
      ["/app.js", "text/javascript; charset=utf-8"],
      ["/img.svg", "image/svg+xml"],
      ["/pic.png", "image/png"],
      ["/photo.jpg", "image/jpeg"],
      ["/photo2.jpeg", "image/jpeg"],
      ["/notes.md", "text/plain; charset=utf-8"],
      ["/icon.ico", "image/x-icon"],
      ["/blob.bin", "application/octet-stream"],
    ];
    await Promise.all(
      cases.map(async ([path, type]) => {
        const res = await fetch(`${base}${path}`);
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toBe(type);
        await res.arrayBuffer();
      }),
    );
  });
});

describe("integrated server (endpoints + load + shared ctx)", () => {
  let server: RuntimeServer;
  let base = "";
  beforeAll(async () => {
    server = await startServer(await builtFixture("mini-full"), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves the static home page rendered through load with ctx data", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware")).toBe("applied");
    expect(await res.text()).toContain("full home: hello from ctx");
  });

  it("serves public endpoints with ctx data and without middleware", async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("x-middleware")).toBeNull();
    await expect(res.json()).resolves.toEqual({ greeting: "hello from ctx", status: "ok" });
  });

  it("validates endpoint input and answers 400 with issues", async () => {
    const ok = await fetch(`${base}/api/echo`, {
      body: JSON.stringify({ text: "hi" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toEqual({ echo: "hi" });
    const bad = await fetch(`${base}/api/echo`, {
      body: JSON.stringify({ text: 1 }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(bad.status).toBe(400);
    const badBody = (await bad.json()) as { error: string; issues: unknown[] };
    expect(badBody.error).toBe("validation_failed");
    expect(badBody.issues).toHaveLength(1);
    const notJson = await fetch(`${base}/api/echo`, { body: "{oops", method: "POST" });
    expect(notJson.status).toBe(415);
  });

  it("rejects unauthenticated calls to a requirement-protected endpoint and accepts the token", async () => {
    const denied = await fetch(`${base}/api/me`);
    expect(denied.status).toBe(401);
    await expect(denied.json()).resolves.toEqual({ error: "unauthorized" });
    const allowed = await fetch(`${base}/api/me`, {
      headers: { authorization: "Bearer secret-token" },
    });
    expect(allowed.status).toBe(200);
    await expect(allowed.json()).resolves.toEqual({ id: "7", name: "Ada" });
  });

  it("answers a JSON 404 for a method mismatch on a declared endpoint path", async () => {
    const res = await fetch(`${base}/api/health`, { method: "POST" });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    await expect(res.json()).resolves.toEqual({ error: "not_found" });
  });

  it("renders load-driven dynamic pages per request and 404s unknown params", async () => {
    const user = await fetch(`${base}/users/7`);
    expect(user.status).toBe(200);
    expect(user.headers.get("x-middleware")).toBe("applied");
    expect(await user.text()).toContain("full user 7 name Ada");
    const missing = await fetch(`${base}/users/42`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("full not found");
    const unknown = await fetch(`${base}/nope`);
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toContain("full not found");
  });
});

describe("runtime server user _headers rules", () => {
  it("applies public/_headers rules to static files on Node", async () => {
    const app = await builtFixture("mini-none-island");
    const server = await startServer(app, { port: 0 });
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const style = await fetch(`${base}/style.css`);
      expect(style.status).toBe(200);
      expect(style.headers.get("cache-control")).toBe("public, max-age=3600");
      expect(style.headers.get("referrer-policy")).toBe("same-origin");
      expect(style.headers.get("x-content-type-options")).toBe("nosniff");
      const guide = await fetch(`${base}/guide`);
      expect(guide.status).toBe(200);
      expect(await guide.text()).toContain("guide page");
      expect(guide.headers.get("x-static-page")).toBe("yes");
      expect(guide.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      expect(guide.headers.get("content-security-policy")).toContain("default-src 'self'");
      const island = await fetch(`${base}/assets/islands/Counter.js`);
      expect(island.status).toBe(200);
      expect(island.headers.get("x-asset")).toBe("yes");
      const staticIsland = await fetch(`${base}/assets/islands/StaticNote.js`);
      expect(staticIsland.status).toBe(404);
      const headersFile = await fetch(`${base}/_headers`);
      expect(headersFile.status).toBe(404);
    } finally {
      await server.close();
    }
  }, 60_000);
});

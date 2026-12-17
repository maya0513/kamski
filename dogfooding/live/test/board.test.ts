import { describe, expect, it } from "vitest";
import { zones as seedZones } from "../server/data.ts";
import config from "../kamski.config.ts";
import { createCtx } from "../kamski.server.ts";
import middleware from "../routes/_middleware.ts";
import { call, cookieRequest, makeApp, saveDisplayName } from "./test-helpers.ts";

describe("app config", () => {
  it("declares the title and site without any kv bindings", () => {
    expect(config.title).toBe("Live Board");
    expect(config.site).toBe("https://live-board.example");
    expect(config.cloudflare).toBeUndefined();
  });
});

describe("createCtx", () => {
  it("copies the seed zones so apps cannot mutate the seeds", () => {
    const ctx = createCtx();
    expect(ctx.zones).toHaveLength(4);
    const first = ctx.zones[0];
    if (first === undefined) {
      throw new Error("expected a zone");
    }
    first.openTasks = 999;
    expect(seedZones[0]?.openTasks).toBe(3);
    expect(createCtx().zones[0]?.openTasks).toBe(3);
    expect(ctx.sessions).toBe(createCtx().sessions);
  });
});

describe("board event stream endpoint", () => {
  it("streams typed update and status events as server-sent events", async () => {
    const app = makeApp();
    const response = await app.dispatch(new Request("http://localhost/api/board/events"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    if (response.body === null) {
      throw new Error("expected a streaming body");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("Gate inspection passed")) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      text += decoder.decode(value, { stream: true });
    }
    await reader.cancel();
    expect(text).toContain("event: update");
    expect(text).toContain("Crane 2 is back in service");
    expect(text).toContain("event: status");
    expect(text).toContain('"openTasks":14');
    expect(text).toContain("id: 1");
    expect(text).toContain("retry: 3000");
    expect(text).toContain("Gate inspection passed");
  });
});

describe("display name endpoint", () => {
  it("stores the display name in a memory session and sets the cookie", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/display-name", {
      body: { displayName: "Rin" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ displayName: "Rin" });
    const setCookies = response.headers.getSetCookie();
    expect(setCookies.some((value) => value.startsWith("live_board_session="))).toBe(true);
    expect(setCookies.some((value) => value.startsWith("kamski_csrf="))).toBe(true);
    const cookie = await saveDisplayName(app, "Kenji");
    const session = await app.ctx.sessions.readSession(cookieRequest("/", cookie));
    expect(session?.data.displayName).toBe("Kenji");
  });

  it("rejects an empty display name", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/display-name", { body: { displayName: "" } });
    expect(response.status).toBe(400);
  });

  it("reads no session for a request without the cookie", async () => {
    const app = makeApp();
    expect(await app.ctx.sessions.readSession(new Request("http://localhost/"))).toBeNull();
  });
});

describe("middleware", () => {
  it("redirects /home to /", async () => {
    const response = await middleware(new Request("http://localhost/home"), async () => {
      throw new Error("next must not be called");
    });
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("/");
  });

  it("stamps the board header on non-HTML responses", async () => {
    const response = await middleware(
      new Request("http://localhost/api/board/events"),
      async () => new Response("ok"),
    );
    expect(response.headers.get("x-live-board")).toBe("dogfooding");
    expect(await response.text()).toBe("ok");
  });

  it("stamps the board header on HTML responses and leaves the framework CSP in place", async () => {
    const response = await middleware(
      new Request("http://localhost/"),
      async () =>
        new Response("<html></html>", {
          headers: {
            "content-security-policy": "script-src 'self' 'nonce-framework'",
            "content-type": "text/html; charset=utf-8",
          },
        }),
    );
    expect(response.headers.get("x-live-board")).toBe("dogfooding");
    expect(response.headers.get("content-security-policy")).toBe(
      "script-src 'self' 'nonce-framework'",
    );
  });
});

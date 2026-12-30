import { describe, expect, it } from "vite-plus/test";
import { createMemoryRateLimitStore, createMemorySessionStore } from "@kamski-js/stores";
import { createSessionManager, type SessionManager } from "@kamski-js/auth";
import {
  defineEndpoint,
  defineJobs,
  multipart,
  raw,
  withResponse,
  type Endpoint,
} from "./index.ts";
import { v } from "@kamski-js/validation";
import { createJobsHarness, createTestClient } from "./testing.ts";

interface Data {
  userId: string;
}

interface Ctx {
  sessions: SessionManager<Data>;
}

const health = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/health",
  },
  async () => ({ ok: true }),
);

const echo = defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string() }) },
    invalidates: [],
    method: "POST",
    output: v.object({ text: v.string() }),
    path: "/api/echo",
  },
  async (input) => ({ text: input.body.text }),
);

const uploadBody = multipart(
  v.object({ note: v.string(), photo: v.file({ types: ["image/png"] }) }),
);

const upload = defineEndpoint(
  {
    auth: "public",
    input: {
      body: uploadBody,
    },
    invalidates: [],
    method: "POST",
    output: v.object({ note: v.string(), size: v.number() }),
    path: "/api/upload",
  },
  async (input) => ({ note: input.body.note, size: input.body.photo.size }),
);

const cookiePlayground = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: raw("text/plain"),
    path: "/api/cookies",
  },
  async () => {
    const response = new Response("ok");
    response.headers.append("set-cookie", "plain=1");
    response.headers.append("set-cookie", "bare");
    response.headers.append("set-cookie", "gone=x; Max-Age=0");
    response.headers.append("set-cookie", "empty=");
    return response;
  },
);

function sessionEndpoints(sessions: SessionManager<Data>): Endpoint[] {
  const sessionReq = sessions.sessionRequirement(),
    csrfReq = sessions.csrfRequirement(sessionReq);
  const login = defineEndpoint(
    {
      auth: "public",
      input: { body: v.object({ userId: v.string() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ userId: v.string() }),
      path: "/api/login",
    },
    async (input, ctx: Ctx) => {
      const { csrfSetCookie, setCookie } = await ctx.sessions.createSession({
        userId: input.body.userId,
      });
      return withResponse({ userId: input.body.userId }, { setCookie: [setCookie, csrfSetCookie] });
    },
  );
  const me = defineEndpoint(
    {
      auth: { requires: [sessionReq] },
      method: "GET",
      output: v.object({ userId: v.string() }),
      path: "/api/me",
    },
    async (_input, _ctx, [session]) => ({ userId: session.data.userId }),
  );
  const logout = defineEndpoint(
    {
      auth: { requires: [sessionReq, csrfReq] },
      invalidates: [],
      method: "POST",
      output: v.object({ ok: v.literal(true) }),
      path: "/api/logout",
    },
    async (_input, _ctx, [session]) => {
      await session.destroy();
      return { ok: true };
    },
  );
  const profile = defineEndpoint(
    {
      auth: { requires: [sessionReq, csrfReq] },
      input: { body: v.object({ name: v.string() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ name: v.string() }),
      path: "/api/profile",
    },
    async (input) => ({ name: input.body.name }),
  );
  return [login, me, logout, profile];
}

function makeSessions(): SessionManager<Data> {
  return createSessionManager<Data>({
    secret: "test-secret-test-secret-test-secret",
    store: createMemorySessionStore<Data>(),
  });
}

function makeClient(options?: { baseUrl?: string; maxBodyBytes?: number }) {
  const sessions = makeSessions(),
    ctx: Ctx = { sessions },
    client = createTestClient(
      [...sessionEndpoints(sessions), health, echo, upload, cookiePlayground],
      { ctx, ...options },
    );
  return { client, ctx, sessions };
}

describe("createTestClient", () => {
  it("serves the declared endpoints without a hand-built route table", async () => {
    const { client } = makeClient();
    const response = await client.request("GET", "/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("answers the API 404 for paths no declaration matches", async () => {
    const { client } = makeClient();
    const response = await client.request("GET", "/api/missing");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("rejects duplicate declarations the way route table generation does", () => {
    expect(() => createTestClient([health, health], { ctx: null })).toThrow(/duplicate route/u);
  });

  it("sends JSON bodies through request and reads the validated response", async () => {
    const { client } = makeClient();
    const response = await client.request("POST", "/api/echo", { body: { text: "hello" } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "hello" });
  });

  it("sends formData bodies through request", async () => {
    const { client } = makeClient();
    const formData = new FormData();
    formData.set("note", "a fossil");
    formData.set("photo", new File(["png-bytes"], "fossil.png", { type: "image/png" }));
    const response = await client.request("POST", "/api/upload", { formData });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ note: "a fossil", size: 9 });
  });

  it("passes request headers through", async () => {
    const { client } = makeClient();
    const response = await client.request("GET", "/api/health", { headers: { "x-test": "1" } });
    expect(response.status).toBe(200);
  });
});

describe("createTestClient cookie jar", () => {
  it("runs the session and CSRF flow on the cookie jar alone", async () => {
    const { client } = makeClient();
    const login = await client.request("POST", "/api/login", { body: { userId: "u-1" } });
    expect(login.status).toBe(200);
    expect(client.cookieValue("kamski_session")).toBeDefined();
    const csrf = client.cookieValue("kamski_csrf");
    if (csrf === undefined) {
      throw new Error("expected a csrf cookie in the jar");
    }
    expect(client.cookieHeader()).toContain("kamski_session=");
    const me = await client.request("GET", "/api/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ userId: "u-1" });
    const noCsrf = await client.request("POST", "/api/profile", { body: { name: "Ada" } });
    expect(noCsrf.status).toBe(403);
    expect(await noCsrf.json()).toEqual({ error: "csrf_failed" });
    const profile = await client.request("POST", "/api/profile", {
      body: { name: "Ada" },
      csrf,
    });
    expect(profile.status).toBe(200);
    expect(await profile.json()).toEqual({ name: "Ada" });
    const logout = await client.request("POST", "/api/logout", { csrf });
    expect(logout.status).toBe(200);
    expect(client.cookieHeader()).toBe("");
    const after = await client.request("GET", "/api/me");
    expect(after.status).toBe(401);
  });

  it("keeps separate jars for clients over one ctx", async () => {
    const sessions = makeSessions(),
      ctx: Ctx = { sessions },
      endpoints = [...sessionEndpoints(sessions), health],
      ada = createTestClient(endpoints, { ctx }),
      kenji = createTestClient(endpoints, { ctx });
    await ada.request("POST", "/api/login", { body: { userId: "u-ada" } });
    expect((await ada.request("GET", "/api/me")).status).toBe(200);
    expect((await kenji.request("GET", "/api/me")).status).toBe(401);
  });

  it("adopts a cookie pair with setCookie and clears the jar with clearCookies", async () => {
    const { client, sessions } = makeClient();
    const { setCookie } = await sessions.createSession({ userId: "u-9" });
    client.setCookie(setCookie);
    expect((await client.request("GET", "/api/me")).status).toBe(200);
    client.clearCookies();
    expect(client.cookieHeader()).toBe("");
    expect((await client.request("GET", "/api/me")).status).toBe(401);
  });

  it("applies the jar rules to response cookies: bare names, empty values, and Max-Age=0 delete", async () => {
    const { client } = makeClient();
    client.setCookie("gone=y");
    client.setCookie("bare=1");
    client.setCookie("empty=z");
    const response = await client.fetch("/api/cookies");
    expect(response.status).toBe(200);
    expect(client.cookieValue("plain")).toBe("1");
    expect(client.cookieValue("gone")).toBeUndefined();
    expect(client.cookieValue("bare")).toBeUndefined();
    expect(client.cookieValue("empty")).toBeUndefined();
  });

  it("lets an explicit cookie win over the jar", async () => {
    const { client } = makeClient();
    await client.request("POST", "/api/login", { body: { userId: "u-1" } });
    const bogus = await client.fetch("/api/me", { headers: { cookie: "kamski_session=bogus" } });
    expect(bogus.status).toBe(401);
    const jarred = await client.fetch("/api/me");
    expect(jarred.status).toBe(200);
    const viaRequest = await client.request("GET", "/api/me", { cookie: "kamski_session=bogus" });
    expect(viaRequest.status).toBe(401);
  });

  it("dispatches raw requests without touching the jar", async () => {
    const { client } = makeClient();
    const login = await client.dispatch(
      new Request("http://localhost/api/login", {
        body: JSON.stringify({ userId: "u-2" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(login.status).toBe(200);
    expect(client.cookieHeader()).toBe("");
    const me = await client.dispatch(new Request("http://localhost/api/me"));
    expect(me.status).toBe(401);
  });

  it("passes fetch init through to the dispatcher", async () => {
    const { client } = makeClient();
    const response = await client.fetch("/api/echo", {
      body: JSON.stringify({ text: "direct" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "direct" });
  });

  it("honors the maxBodyBytes and hooks options", async () => {
    let requests = 0;
    const client = createTestClient([echo], {
      ctx: null,
      hooks: {
        onRequest: () => {
          requests += 1;
        },
      },
      maxBodyBytes: 8,
    });
    const response = await client.request("POST", "/api/echo", { body: { text: "much too long" } });
    expect(response.status).toBe(413);
    expect(requests).toBe(1);
  });

  it("resolves relative urls against baseUrl and accepts absolute urls", async () => {
    const client = createTestClient([health], { baseUrl: "http://api.test", ctx: null });
    expect((await client.fetch("/api/health")).status).toBe(200);
    expect((await client.fetch("http://api.test/api/health")).status).toBe(200);
    expect((await client.request("GET", "/api/health")).status).toBe(200);
  });
});

describe("createTestClient client ip", () => {
  it("attaches the declared client ip and lets a request override it", async () => {
    const limited = defineEndpoint(
        {
          auth: "public",
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/api/limited",
          rateLimits: [
            {
              key: "ip" as const,
              onMissingIp: "reject" as const,
              limit: 1,
              store: createMemoryRateLimitStore(),
              windowSeconds: 60,
            },
          ],
        },
        async () => ({ ok: true }),
      ),
      client = createTestClient([limited], { clientIp: "203.0.113.7", ctx: {} });
    expect((await client.request("GET", "/api/limited")).status).toBe(200);
    expect((await client.request("GET", "/api/limited")).status).toBe(429);
    expect((await client.request("GET", "/api/limited", { clientIp: "203.0.113.8" })).status).toBe(
      200,
    );
    expect((await client.fetch("/api/limited")).status).toBe(429);
    expect((await client.dispatch(new Request("http://localhost/api/limited"))).status).toBe(429);
  });
});

describe("createJobsHarness", () => {
  it("fires a scheduled occurrence through the memory queue", async () => {
    const done: string[] = [],
      jobs = defineJobs({
        jobs: {
          tick: {
            handler: () => {
              done.push("ran");
            },
            payload: v.null(),
          },
        },
        schedules: [
          { cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" },
        ],
      }),
      harness = createJobsHarness({ ctx: {}, jobs });
    await harness.fireSchedule("hourly", new Date("2026-12-15T11:00:00Z"));
    await harness.drain();
    expect(done).toEqual(["ran"]);
    expect(harness.deadLetters()).toEqual([]);
  });
});

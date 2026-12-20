import { describe, expect, it, vi } from "vite-plus/test";
import { createDispatcher, setClientIp, defineRoute, type Endpoint } from "@kamski-js/backend";
import { defineLoginEndpoint, defineLogoutEndpoint, defineRoleRequirement } from "./index.ts";
import { createMemoryRateLimitStore, type RateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { cookiePair, manager, type SessionData } from "./session.test-helpers.ts";

interface Ctx {
  events: string[];
  rateLimitStore: RateLimitStore;
}

function route(endpoint: Endpoint) {
  return defineRoute({
    auth: endpoint.access.kind,
    endpoint,
    method: endpoint.method,
    path: endpoint.path,
    segments: endpoint.segments,
  });
}

function loginRequest(email: string, password: string): Request {
  return new Request("http://localhost/api/login", {
    body: JSON.stringify({ email, password }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

describe("defineLoginEndpoint", () => {
  it("creates a session for the authenticated principal and reports failure otherwise", async () => {
    const sessions = manager(),
      ctx: Ctx = { events: [], rateLimitStore: createMemoryRateLimitStore() },
      endpoint = defineLoginEndpoint({
        authenticate: ({ email, password }, context: Readonly<Ctx>) => {
          context.events.push(`authenticate:${email}`);
          return password === "correct" ? { id: "u-1", name: "Mina" } : null;
        },
        onFailure: (email, context: Readonly<Ctx>) => {
          context.events.push(`failure:${email}`);
        },
        onSuccess: (email, principal, context: Readonly<Ctx>) => {
          context.events.push(`success:${email}:${principal.id}`);
        },
        output: v.object({ name: v.string() }),
        present: (principal) => ({ name: principal.name }),
        session: (principal): SessionData => ({ userId: principal.id }),
        sessions,
      }),
      handler = createDispatcher([route(endpoint)], ctx);
    expect(endpoint.method).toBe("POST");
    expect(endpoint.path).toBe("/api/login");
    expect(Object.keys(endpoint.errors)).toEqual(["401"]);
    const malformed = await handler(loginRequest("mina", "correct"));
    expect(malformed.status).toBe(400);
    const failed = await handler(loginRequest("mina@example.com", "wrong"));
    expect(failed.status).toBe(401);
    await expect(failed.json()).resolves.toEqual({ error: "invalid_credentials" });
    const ok = await handler(loginRequest("mina@example.com", "correct"));
    expect(ok.status).toBe(200);
    await expect(ok.clone().json()).resolves.toEqual({ name: "Mina" });
    expect(ok.headers.getSetCookie()).toHaveLength(2);
    expect(ctx.events).toEqual([
      "authenticate:mina@example.com",
      "failure:mina@example.com",
      "authenticate:mina@example.com",
      "success:mina@example.com:u-1",
    ]);
  });

  it("limits failed attempts per normalized email and clears the window on success", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      const sessions = manager(),
        ctx: Ctx = { events: [], rateLimitStore: createMemoryRateLimitStore() },
        endpoint = defineLoginEndpoint({
          authenticate: ({ email, password }, context: Readonly<Ctx>) => {
            context.events.push(`authenticate:${email}`);
            return password === "correct" ? { id: "u-1", name: "Mina" } : null;
          },
          onFailure: (email, context: Readonly<Ctx>) => {
            context.events.push(`failure:${email}`);
          },
          onSuccess: (email, principal, context: Readonly<Ctx>) => {
            context.events.push(`success:${email}:${principal.id}`);
          },
          output: v.object({ name: v.string() }),
          present: (principal) => ({ name: principal.name }),
          rateLimits: [
            {
              limit: 2,
              store: (context: Readonly<Ctx>) => context.rateLimitStore,
              windowSeconds: 900,
            },
          ],
          session: (principal): SessionData => ({ userId: principal.id }),
          sessions,
        }),
        handler = createDispatcher([route(endpoint)], ctx);
      expect(Object.keys(endpoint.errors)).toEqual(["401", "429"]);
      expect((await handler(loginRequest("Mina@Example.com", "wrong"))).status).toBe(401);
      expect((await handler(loginRequest("mina@example.com", "wrong"))).status).toBe(401);
      const limited = await handler(loginRequest("mina@example.com", "correct"));
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBe("900");
      expect(limited.headers.get("x-kamski-declared-error")).toBe("1");
      await expect(limited.json()).resolves.toEqual({ error: "rate_limited" });
      expect((await handler(loginRequest("ren@example.com", "correct"))).status).toBe(200);
      now.mockReturnValue(900_000);
      expect((await handler(loginRequest("mina@example.com", "wrong"))).status).toBe(401);
      expect((await handler(loginRequest("mina@example.com", "correct"))).status).toBe(200);
      expect((await handler(loginRequest("mina@example.com", "wrong"))).status).toBe(401);
      expect((await handler(loginRequest("mina@example.com", "correct"))).status).toBe(200);
      expect(ctx.events).toContain("failure:Mina@Example.com");
      expect(ctx.events).toContain("success:mina@example.com:u-1");
    } finally {
      now.mockRestore();
    }
  });

  it("limits failed attempts by client ip or a custom key when declared", async () => {
    const sessions = manager(),
      byIp = defineLoginEndpoint({
        authenticate: ({ password }) =>
          password === "correct" ? { id: "u-1", name: "Mina" } : null,
        output: v.object({ name: v.string() }),
        present: (principal) => ({ name: principal.name }),
        rateLimits: [
          {
            key: "ip" as const,
            onMissingIp: "reject" as const,
            limit: 1,
            store: createMemoryRateLimitStore(),
            windowSeconds: 60,
          },
        ],
        session: (principal): SessionData => ({ userId: principal.id }),
        sessions,
      }),
      ipHandler = createDispatcher([route(byIp)], {
        events: [],
        rateLimitStore: createMemoryRateLimitStore(),
      } satisfies Ctx),
      first = loginRequest("mina@example.com", "wrong"),
      second = loginRequest("ren@example.com", "correct");
    setClientIp(first, "203.0.113.7");
    setClientIp(second, "203.0.113.7");
    expect((await ipHandler(first)).status).toBe(401);
    expect((await ipHandler(second)).status).toBe(429);
    const custom = defineLoginEndpoint({
        authenticate: ({ password }) =>
          password === "correct" ? { id: "u-1", name: "Mina" } : null,
        output: v.object({ name: v.string() }),
        present: (principal) => ({ name: principal.name }),
        rateLimits: [
          {
            key: (email: string) => email.split("@")[1] ?? email,
            limit: 1,
            store: createMemoryRateLimitStore(),
            windowSeconds: 60,
          },
        ],
        session: (principal): SessionData => ({ userId: principal.id }),
        sessions,
      }),
      customHandler = createDispatcher([route(custom)], {
        events: [],
        rateLimitStore: createMemoryRateLimitStore(),
      } satisfies Ctx);
    expect((await customHandler(loginRequest("mina@example.com", "wrong"))).status).toBe(401);
    expect((await customHandler(loginRequest("ren@example.com", "correct"))).status).toBe(429);
    expect((await customHandler(loginRequest("ren@other.example", "correct"))).status).toBe(200);
  });
});

describe("defineLoginEndpoint rate limits", () => {
  it("limits failures by email and client ip together and rejects the singular option", async () => {
    const sessions = manager(),
      store = createMemoryRateLimitStore(),
      endpoint = defineLoginEndpoint({
        authenticate: ({ password }) => (password === "correct" ? { id: "u-1" } : null),
        output: v.object({ name: v.string() }),
        present: () => ({ name: "Mina" }),
        rateLimits: [
          { limit: 5, store, windowSeconds: 900 },
          {
            key: "ip" as const,
            limit: 2,
            onMissingIp: "reject" as const,
            store,
            windowSeconds: 900,
          },
        ],
        session: (principal): SessionData => ({ userId: principal.id }),
        sessions,
      }),
      handler = createDispatcher([route(endpoint)], {
        events: [],
        rateLimitStore: store,
      } satisfies Ctx),
      attempt = async (email: string, ip?: string): Promise<Response> => {
        const request = loginRequest(email, "wrong");
        if (ip !== undefined) {
          setClientIp(request, ip);
        }
        return handler(request);
      };
    expect((await attempt("mina@example.com")).status).toBe(429);
    expect((await attempt("mina@example.com", "203.0.113.1")).status).toBe(401);
    expect((await attempt("ren@example.com", "203.0.113.1")).status).toBe(401);
    expect((await attempt("sora@example.com", "203.0.113.1")).status).toBe(429);
    expect((await attempt("sora@example.com", "203.0.113.2")).status).toBe(401);
    expect(() =>
      defineLoginEndpoint({
        authenticate: () => null,
        output: v.object({ name: v.string() }),
        present: () => ({ name: "Mina" }),
        rateLimit: { limit: 1, store, windowSeconds: 60 },
        session: (): SessionData => ({ userId: "u-1" }),
        sessions,
      } as never),
    ).toThrow("login endpoint declares rateLimit: declare rateLimits as an array");
  });

  it("declares a custom path", () => {
    const endpoint = defineLoginEndpoint({
      authenticate: () => null,
      output: v.object({ name: v.string() }),
      path: "/sign-in",
      present: (principal: { name: string }) => ({ name: principal.name }),
      session: (): SessionData => ({ userId: "u-1" }),
      sessions: manager(),
    });
    expect(endpoint.path).toBe("/sign-in");
  });
});

describe("defineLogoutEndpoint", () => {
  it("destroys the session after the app hook", async () => {
    const sessions = manager(),
      sessionRequirement = sessions.sessionRequirement(),
      ctx: Ctx = { events: [], rateLimitStore: createMemoryRateLimitStore() },
      endpoint = defineLogoutEndpoint({
        csrfRequirement: sessions.csrfRequirement(sessionRequirement),
        onLogout: (session, context: Readonly<Ctx>) => {
          context.events.push(`logout:${session.data.userId}`);
        },
        sessionRequirement,
      }),
      handler = createDispatcher([route(endpoint)], ctx),
      { session, setCookie } = await sessions.createSession({ userId: "u-1" }),
      token = await sessions.issueCsrfToken(session.id);
    expect(endpoint.path).toBe("/api/logout");
    const response = await handler(
      new Request("http://localhost/api/logout", {
        headers: { cookie: cookiePair(setCookie), "x-csrf-token": token },
        method: "POST",
      }),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(ctx.events).toEqual(["logout:u-1"]);
    const readRequest = new Request("http://localhost/", {
      headers: { cookie: cookiePair(setCookie) },
    });
    await expect(sessions.readSession(readRequest)).resolves.toBeNull();
  });

  it("declares a custom path without a hook", async () => {
    const sessions = manager(),
      sessionRequirement = sessions.sessionRequirement(),
      endpoint = defineLogoutEndpoint({
        csrfRequirement: sessions.csrfRequirement(sessionRequirement),
        path: "/sign-out",
        sessionRequirement,
      }),
      handler = createDispatcher([route(endpoint)], {}),
      { session, setCookie } = await sessions.createSession({ userId: "u-1" }),
      token = await sessions.issueCsrfToken(session.id),
      response = await handler(
        new Request("http://localhost/sign-out", {
          headers: { cookie: cookiePair(setCookie), "x-csrf-token": token },
          method: "POST",
        }),
      );
    expect(endpoint.path).toBe("/sign-out");
    expect(response.status).toBe(200);
  });
});

describe("defineRoleRequirement", () => {
  it("admits the minimum role and above and refuses below and unknown roles", async () => {
    const sessions = manager(),
      sessionRequirement = sessions.sessionRequirement(),
      requirement = defineRoleRequirement(sessionRequirement, {
        minimum: "member",
        order: ["viewer", "member", "admin"],
        roleOf: (session) => session.data.userId,
      });
    expect(requirement.name).toBe("role:member");
    expect(requirement.dependsOn).toEqual([sessionRequirement]);
    expect(requirement.openapi?.description).toBe("Requires the member role or above.");
    const resolve = async (role: string) =>
      requirement.resolve(new Request("http://localhost/"), null, [
        { data: { userId: role }, destroy: vi.fn(async () => undefined), id: "s-1" },
      ]);
    await expect(resolve("admin")).resolves.toMatchObject({ ok: true });
    await expect(resolve("member")).resolves.toMatchObject({ ok: true });
    const viewer = await resolve("viewer");
    expect(viewer.ok).toBe(false);
    if (!viewer.ok) {
      expect(viewer.response.status).toBe(403);
      await expect(viewer.response.json()).resolves.toEqual({ error: "forbidden" });
    }
    await expect(resolve("ghost")).resolves.toMatchObject({ ok: false });
  });

  it("rejects an order without the minimum role or with repeats", () => {
    const sessions = manager(),
      sessionRequirement = sessions.sessionRequirement();
    expect(() =>
      defineRoleRequirement(sessionRequirement, {
        minimum: "member",
        order: ["viewer", "admin"],
        roleOf: (session) => session.data.userId,
      }),
    ).toThrow("role order must list each role once");
    expect(() =>
      defineRoleRequirement(sessionRequirement, {
        minimum: "member",
        order: ["member", "member"],
        roleOf: (session) => session.data.userId,
      }),
    ).toThrow("role order must list each role once");
  });
});

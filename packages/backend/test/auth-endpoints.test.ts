import { describe, expect, it, vi } from "vite-plus/test";
import {
  createDispatcher,
  defineLoginEndpoint,
  defineLogoutEndpoint,
  defineRoleRequirement,
  defineRoute,
  v,
  type Endpoint,
} from "../src/index.ts";
import { cookiePair, manager, type SessionData } from "./session-helpers.ts";

interface Ctx {
  events: string[];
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
      ctx: Ctx = { events: [] },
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

  it("answers the declared rate limit response and records attempts through the app policy", async () => {
    const sessions = manager(),
      ctx: Ctx = { events: [] },
      checks = [30, 0, 0],
      endpoint = defineLoginEndpoint({
        authenticate: ({ password }) =>
          password === "correct" ? { id: "u-1", name: "Mina" } : null,
        output: v.object({ name: v.string() }),
        present: (principal) => ({ name: principal.name }),
        rateLimit: {
          check: (email, context: Readonly<Ctx>) => {
            context.events.push(`check:${email}`);
            return checks.shift() ?? 0;
          },
          recordFailure: (email, context: Readonly<Ctx>) => {
            context.events.push(`failure:${email}`);
          },
          recordSuccess: (email, context: Readonly<Ctx>) => {
            context.events.push(`success:${email}`);
          },
        },
        session: (principal): SessionData => ({ userId: principal.id }),
        sessions,
      }),
      handler = createDispatcher([route(endpoint)], ctx);
    expect(Object.keys(endpoint.errors)).toEqual(["401", "429"]);
    const limited = await handler(loginRequest("mina@example.com", "correct"));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("30");
    await expect(limited.json()).resolves.toEqual({ error: "rate_limited" });
    const failed = await handler(loginRequest("mina@example.com", "wrong"));
    expect(failed.status).toBe(401);
    const ok = await handler(loginRequest("mina@example.com", "correct"));
    expect(ok.status).toBe(200);
    expect(ctx.events).toEqual([
      "check:mina@example.com",
      "check:mina@example.com",
      "failure:mina@example.com",
      "check:mina@example.com",
      "success:mina@example.com",
    ]);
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
      ctx: Ctx = { events: [] },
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

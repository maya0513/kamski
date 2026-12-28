import { createDispatcher } from "@kamski-js/backend";
import { createMemoryAuthStateStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { entryOf } from "./dispatch.test-helpers.ts";
import { defineLoginEndpoint, defineOAuthEndpoints } from "./index.ts";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData,
} from "./session.test-helpers.ts";

describe("presented session destruction", () => {
  it("destroys the presented session when login issues a new one", async () => {
    const sessions = manager(),
      presented = await sessions.createSession({ userId: "old" }),
      endpoint = defineLoginEndpoint({
        authenticate: ({ password }) => (password === "correct" ? { id: "new" } : null),
        output: v.object({ id: v.string() }),
        present: (principal) => principal,
        session: (principal): SessionData => ({ userId: principal.id }),
        sessions,
      }),
      handler = createDispatcher([entryOf(endpoint)], {});
    const failed = await handler(
      new Request("http://localhost/api/login", {
        body: JSON.stringify({ email: "mina@example.com", password: "wrong" }),
        headers: {
          "content-type": "application/json",
          cookie: cookiePair(presented.setCookie),
        },
        method: "POST",
      }),
    );
    expect(failed.status).toBe(401);
    await expect(
      sessions.readSession(requestWithCookie(cookiePair(presented.setCookie))),
    ).resolves.toMatchObject({ data: { userId: "old" } });
    const ok = await handler(
      new Request("http://localhost/api/login", {
        body: JSON.stringify({ email: "mina@example.com", password: "correct" }),
        headers: {
          "content-type": "application/json",
          cookie: cookiePair(presented.setCookie),
        },
        method: "POST",
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.getSetCookie()).toHaveLength(4);
    await expect(
      sessions.readSession(requestWithCookie(cookiePair(presented.setCookie))),
    ).resolves.toBeNull();
  });

  it("destroys the presented session when the OAuth callback issues a new one", async () => {
    const sessions = manager(),
      presented = await sessions.createSession({ userId: "old" }),
      endpoints = defineOAuthEndpoints<Record<string, never>, { id: string }, SessionData>({
        exchange: async () => ({ id: "new" }),
        provider: {
          authorizationUrl: "https://provider.example/authorize",
          clientId: "client-1",
        },
        redirectUri: "https://app.example/api/auth/oauth/callback",
        session: (principal) => ({ userId: principal.id }),
        sessions,
        stateStore: createMemoryAuthStateStore(),
      }),
      handler = createDispatcher([entryOf(endpoints.authorize), entryOf(endpoints.callback)], {}),
      authorize = await handler(new Request("http://localhost/api/auth/oauth")),
      state = new URL(authorize.headers.get("location") as string).searchParams.get("state"),
      stateCookie = cookiePair(authorize.headers.getSetCookie()[0] as string),
      callback = await handler(
        new Request(`http://localhost/api/auth/oauth/callback?code=code-1&state=${state}`, {
          headers: { cookie: `${stateCookie}; ${cookiePair(presented.setCookie)}` },
        }),
      );
    expect(callback.status).toBe(302);
    expect(callback.headers.getSetCookie()).toHaveLength(5);
    await expect(
      sessions.readSession(requestWithCookie(cookiePair(presented.setCookie))),
    ).resolves.toBeNull();
  });
});

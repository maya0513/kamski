import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, defineRequirement } from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";
import { documentOf, makeApp, operationOf } from "./openapi.test-helpers.ts";
import { manager } from "./session.test-helpers.ts";

describe("generateOpenApi auth declarations", () => {
  it("carries the session cookie scheme and the CSRF header from the declarations", () => {
    const { routes } = makeApp(),
      doc = documentOf(routes);
    expect(doc.components).toEqual({
      securitySchemes: {
        sessionCookie: { in: "cookie", name: "app_session", type: "apiKey" },
      },
    });
    expect(operationOf(doc, "/me", "get").security).toEqual([{ sessionCookie: [] }]);
    const profile = operationOf(doc, "/profile", "post");
    expect(profile.security).toEqual([{ sessionCookie: [] }]);
    expect(profile.parameters).toEqual([
      { in: "header", name: "x-csrf-token", required: true, schema: { type: "string" } },
    ]);
    const health = operationOf(doc, "/health", "get");
    expect(health).not.toHaveProperty("security");
    expect(health).not.toHaveProperty("parameters");
    const custom = operationOf(doc, "/custom", "get");
    expect(custom).not.toHaveProperty("security");
    expect(custom.responses).not.toHaveProperty("401");
  });

  it("omits components entirely when every endpoint is public", () => {
    const { health } = makeApp(),
      doc = documentOf([entryOf(health)]);
    expect(doc).not.toHaveProperty("components");
  });

  it("names a scheme per distinct session cookie across routes", () => {
    const first = manager({ cookieName: "first_session" }),
      second = manager({ cookieName: "second_session" }),
      firstMe = defineEndpoint(
        {
          auth: { requires: [first.sessionRequirement()] },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/first-me",
        },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      ),
      secondMe = defineEndpoint(
        {
          auth: { requires: [second.sessionRequirement()] },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/second-me",
        },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      ),
      alsoFirst = defineEndpoint(
        {
          auth: { requires: [first.sessionRequirement()] },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/also-first",
        },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      ),
      doc = documentOf([entryOf(firstMe), entryOf(secondMe), entryOf(alsoFirst)]);
    expect(doc.components?.securitySchemes).toEqual({
      sessionCookie: { in: "cookie", name: "first_session", type: "apiKey" },
      sessionCookie2: { in: "cookie", name: "second_session", type: "apiKey" },
    });
    expect(operationOf(doc, "/second-me", "get").security).toEqual([{ sessionCookie2: [] }]);
    expect(operationOf(doc, "/also-first", "get").security).toEqual([{ sessionCookie: [] }]);
  });

  it("lists a repeated session cookie and CSRF header once", () => {
    const sessions = manager({ cookieName: "app_session" }),
      sessionReq = sessions.sessionRequirement(),
      csrfReq = sessions.csrfRequirement(sessionReq),
      extraSession = Object.freeze({
        ...defineRequirement<boolean, unknown>("extra-session", async () => ({
          ok: true as const,
          value: true,
        })),
        kamskiCookieName: "app_session",
        kamskiKind: "session" as const,
      }),
      extraCsrf = Object.freeze({
        ...defineRequirement<boolean, unknown, [typeof sessionReq]>(
          "extra-csrf",
          [sessionReq],
          async () => ({ ok: true as const, value: true }),
        ),
        kamskiHeaderName: "x-csrf-token",
        kamskiKind: "csrf" as const,
      }),
      declared = defineEndpoint(
        {
          auth: { requires: [sessionReq, extraSession, csrfReq, extraCsrf] },
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/repeated",
        },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      ),
      doc = documentOf([entryOf(declared)]),
      operation = operationOf(doc, "/repeated", "post");
    expect(operation.security).toEqual([{ sessionCookie: [] }]);
    expect(operation.parameters).toEqual([
      { in: "header", name: "x-csrf-token", required: true, schema: { type: "string" } },
    ]);
  });
});

describe("generateOpenApi requirement declarations", () => {
  it("throws when a session requirement declares no cookie name", () => {
    const bareSession = Object.freeze({
        ...defineRequirement<boolean, unknown>("session", async () => ({
          ok: true as const,
          value: true,
        })),
        kamskiKind: "session" as const,
      }),
      declared = defineEndpoint(
        {
          auth: { requires: [bareSession] },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/bare-session",
        },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      );
    expect(() => documentOf([entryOf(declared)])).toThrow(
      "endpoint GET /bare-session declares a session requirement without a cookie name",
    );
  });

  it("throws when a CSRF requirement declares no header name", () => {
    const sessions = manager(),
      sessionReq = sessions.sessionRequirement(),
      bareCsrf = Object.freeze({
        ...defineRequirement<boolean, unknown, [typeof sessionReq]>(
          "csrf",
          [sessionReq],
          async () => ({
            ok: true as const,
            value: true,
          }),
        ),
        kamskiKind: "csrf" as const,
      }),
      declared = defineEndpoint(
        {
          auth: { requires: [sessionReq, bareCsrf] },
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/bare-csrf",
        },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      );
    expect(() => documentOf([entryOf(declared)])).toThrow(
      "endpoint POST /bare-csrf declares a CSRF requirement without a header name",
    );
  });
});

describe("generateOpenApi framework auth responses", () => {
  it("adds 401 and 403 parts to session endpoints only", () => {
    const { routes } = makeApp(),
      doc = documentOf(routes),
      profile = operationOf(doc, "/profile", "post");
    expect(profile.responses["401"]?.description).toBe("Unauthorized");
    expect(profile.responses["403"]?.description).toBe(
      "CSRF verification failed; Native form submission not accepted",
    );
    const health = operationOf(doc, "/health", "get");
    expect(health.responses).not.toHaveProperty("401");
    expect(health.responses).not.toHaveProperty("403");
  });
});

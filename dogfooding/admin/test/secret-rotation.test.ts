import { createMemorySessionStore } from "@kamski-js/stores";
import { createSessionManager, defineDeferredSessionManager } from "@kamski-js/auth";
import { resolvePreviousSecrets } from "@kamski-js/backend";
import { afterEach, describe, expect, it, vi } from "vitest";

const spec = { developmentDefault: "development-test-secret-0123456789", name: "SESSION_SECRET" };

afterEach(() => {
  vi.unstubAllEnvs();
});

function cookieRequest(cookie: string): Request {
  const request = new Request("http://localhost/");
  request.headers.set("cookie", cookie);
  return request;
}

describe("resolvePreviousSecrets", () => {
  const rotating = { ...spec, previousName: "SESSION_SECRET_PREVIOUS" };

  it("returns no previous secret when rotation is not declared or not set", () => {
    expect(resolvePreviousSecrets(spec, {})).toEqual([]);
    expect(resolvePreviousSecrets(rotating, {})).toEqual([]);
    vi.stubEnv("SESSION_SECRET_PREVIOUS", "");
    expect(resolvePreviousSecrets(rotating, undefined)).toEqual([]);
  });

  it("reads the previous secret from a bound env and from the process env", () => {
    expect(
      resolvePreviousSecrets(rotating, {
        SESSION_SECRET_PREVIOUS: "previous-secret-value-that-is-long-enough",
      }),
    ).toEqual(["previous-secret-value-that-is-long-enough"]);
    vi.stubEnv("SESSION_SECRET_PREVIOUS", "process-previous-secret-that-is-long-enough");
    expect(resolvePreviousSecrets(rotating, undefined)).toEqual([
      "process-previous-secret-that-is-long-enough",
    ]);
  });

  it("rejects a previous secret shorter than 32 bytes", () => {
    expect(() => resolvePreviousSecrets(rotating, { SESSION_SECRET_PREVIOUS: "short" })).toThrow(
      "SESSION_SECRET_PREVIOUS must be at least 32 bytes",
    );
  });

  it("accepts a session and CSRF token issued under the previous secret", async () => {
    const store = createMemorySessionStore<{ name: string }>();
    const oldManager = createSessionManager<{ name: string }>({
      cookieName: "test_session",
      secret: "previous-secret-value-that-is-long-enough",
      store,
      ttlSeconds: 3600,
    });
    const { csrfSetCookie, session, setCookie } = await oldManager.createSession({
      name: "Rin",
    });
    const deferred = defineDeferredSessionManager<{ name: string }>({
      cookieName: "test_session",
      secret: rotating,
      slidingExpiration: undefined,
      store,
      ttlSeconds: 3600,
    });
    deferred.bind({
      SESSION_SECRET: "current-secret-value-that-is-long-enough",
      SESSION_SECRET_PREVIOUS: "previous-secret-value-that-is-long-enough",
    });
    const cookie = setCookie.split(";")[0] as string;
    expect((await deferred.sessions.readSession(cookieRequest(cookie)))?.data.name).toBe("Rin");
    const sessionRequirement = deferred.sessions.sessionRequirement();
    const resolved = await sessionRequirement.resolve(cookieRequest(cookie), {}, []);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) {
      throw new Error("expected the rotated session requirement to resolve");
    }
    const csrf = (csrfSetCookie.split(";")[0] as string).slice("kamski_csrf=".length);
    const csrfRequest = cookieRequest(cookie);
    csrfRequest.headers.set("x-csrf-token", csrf);
    const csrfResolved = await deferred.sessions
      .csrfRequirement(sessionRequirement)
      .resolve(csrfRequest, {}, [resolved.value]);
    expect(csrfResolved).toEqual({ ok: true, value: true });
    expect(session.id).not.toBe("");
    const fresh = await deferred.sessions.createSession({ name: "Kenji" });
    const freshCookie = fresh.setCookie.split(";")[0] as string;
    expect((await oldManager.readSession(cookieRequest(freshCookie)))?.data.name).toBeUndefined();
  });
});

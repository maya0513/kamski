import {
  createMemorySessionStore,
  defineDeferredSessionManager,
  lookupEnv,
  resolveSecret,
} from "@kamski-js/backend";
import { afterEach, describe, expect, it, vi } from "vitest";
import { users } from "../server/data.ts";
import { createCtx } from "../kamski.server.ts";
import {
  createLoginRateLimiter,
  LOGIN_MAX_ENTRIES,
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_MS,
} from "../server/login-rate-limit.ts";
import {
  constantTimeEqual,
  hashPassword,
  verifyCredentialPassword,
  verifyPassword,
} from "../server/passwords.ts";
import { sessionSecretSpec } from "../server/secrets.ts";
import { call, makeApp } from "./helpers.ts";

describe("bound worker env at createCtx", () => {
  it("requires SESSION_SECRET, then binds it and the demo password overrides", async () => {
    expect(() => createCtx({})).toThrow("SESSION_SECRET must be set in production");
    const ctx = createCtx({
      DEMO_ADMIN_PASSWORD: "bound-override-password",
      SESSION_SECRET: "bound-worker-secret-that-is-long-enough",
    });
    const user = ctx.users.find((entry) => entry.email === "admin@console.example");
    expect(await ctx.verifyPassword(user, "bound-override-password")).toBe(true);
    expect(await ctx.verifyPassword(user, "harbor-light")).toBe(false);
  });
});

const spec = { developmentDefault: "development-test-secret-0123456789", name: "SESSION_SECRET" };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("session secret declaration", () => {
  it("names SESSION_SECRET and carries a development default of at least 32 bytes", () => {
    expect(sessionSecretSpec.name).toBe("SESSION_SECRET");
    expect(sessionSecretSpec.developmentDefault).toContain("development");
    expect(
      new TextEncoder().encode(sessionSecretSpec.developmentDefault).length,
    ).toBeGreaterThanOrEqual(32);
  });
});

describe("lookupEnv and resolveSecret", () => {
  it("reads a value from a bound worker env", () => {
    const env = { SESSION_SECRET: "worker-secret-value-that-is-long-enough" };
    expect(lookupEnv("SESSION_SECRET", env)).toEqual({
      production: true,
      value: "worker-secret-value-that-is-long-enough",
    });
    expect(resolveSecret(spec, env)).toBe("worker-secret-value-that-is-long-enough");
  });

  it("requires the secret in a bound worker env", () => {
    expect(() => resolveSecret(spec, {})).toThrow("SESSION_SECRET must be set in production");
    expect(() => resolveSecret(spec, { SESSION_SECRET: "" })).toThrow(
      "SESSION_SECRET must be set in production",
    );
    expect(() => resolveSecret(spec, { SESSION_SECRET: 42 })).toThrow(
      "SESSION_SECRET must be set in production",
    );
    expect(() => resolveSecret(spec, null)).toThrow("SESSION_SECRET must be set in production");
    expect(() => resolveSecret(spec, "env")).toThrow("SESSION_SECRET must be set in production");
  });

  it("reads a value from the process env on Node", () => {
    vi.stubEnv("SESSION_SECRET", "process-secret-value-that-is-long-enough");
    expect(resolveSecret(spec, undefined)).toBe("process-secret-value-that-is-long-enough");
  });

  it("uses the development default on Node outside production", () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(resolveSecret(spec, undefined)).toBe(spec.developmentDefault);
    expect(lookupEnv("SESSION_SECRET", undefined)).toEqual({
      production: false,
      value: undefined,
    });
  });

  it("requires the secret on Node in production", () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => resolveSecret(spec, undefined)).toThrow(
      "SESSION_SECRET must be set in production",
    );
  });

  it("uses the development default when the process global is absent", () => {
    const holder = globalThis as { process?: unknown };
    const original = holder.process;
    holder.process = undefined;
    try {
      expect(resolveSecret(spec, undefined)).toBe(spec.developmentDefault);
    } finally {
      holder.process = original;
    }
  });

  it("rejects secrets shorter than 32 bytes from every source", () => {
    expect(() => resolveSecret(spec, { SESSION_SECRET: "short" })).toThrow(
      "SESSION_SECRET must be at least 32 bytes",
    );
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(() =>
      resolveSecret({ developmentDefault: "short", name: "SESSION_SECRET" }, undefined),
    ).toThrow("SESSION_SECRET must be at least 32 bytes");
  });
});

function makeDeferred() {
  return defineDeferredSessionManager<{ name: string }>({
    cookieName: "test_session",
    secret: spec,
    slidingExpiration: undefined,
    store: createMemorySessionStore<{ name: string }>(),
    ttlSeconds: 3600,
  });
}

function cookieRequest(cookie: string): Request {
  const request = new Request("http://localhost/");
  request.headers.set("cookie", cookie);
  return request;
}

describe("defineDeferredSessionManager", () => {
  it("creates the manager lazily with the development default on Node", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("NODE_ENV", "development");
    const deferred = makeDeferred();
    deferred.bind(undefined);
    const { session, setCookie } = await deferred.sessions.createSession({ name: "Rin" });
    const cookie = setCookie.split(";")[0] as string;
    expect((await deferred.sessions.readSession(cookieRequest(cookie)))?.data.name).toBe("Rin");
    await deferred.sessions.updateSession(session.id, { name: "Kenji" });
    expect((await deferred.sessions.readSession(cookieRequest(cookie)))?.data.name).toBe("Kenji");
    const rotated = await deferred.sessions.rotateSession(cookieRequest(cookie), { name: "Mina" });
    const rotatedCookie = rotated.setCookie.split(";")[0] as string;
    expect((await deferred.sessions.readSession(cookieRequest(rotatedCookie)))?.data.name).toBe(
      "Mina",
    );
    expect(await deferred.sessions.issueCsrfToken(rotated.session.id)).not.toBe("");
    await deferred.sessions.destroySession(cookieRequest(rotatedCookie));
    expect(await deferred.sessions.readSession(cookieRequest(rotatedCookie))).toBeNull();
    const second = await deferred.sessions.createSession({ name: "Theo" });
    await deferred.sessions.destroySessionById(second.session.id);
    const secondCookie = second.setCookie.split(";")[0] as string;
    expect(await deferred.sessions.readSession(cookieRequest(secondCookie))).toBeNull();
  });

  it("binds the secret from a worker env and keeps the first binding", async () => {
    const deferred = makeDeferred();
    expect(() => deferred.bind({})).toThrow("SESSION_SECRET must be set in production");
    deferred.bind({ SESSION_SECRET: "first-worker-secret-that-is-long-enough" });
    deferred.bind({ SESSION_SECRET: "second-worker-secret-that-is-long-enough" });
    const { setCookie } = await deferred.sessions.createSession({ name: "Rin" });
    const cookie = setCookie.split(";")[0] as string;
    expect((await deferred.sessions.readSession(cookieRequest(cookie)))?.data.name).toBe("Rin");
    deferred.bind({ SESSION_SECRET: "third-worker-secret-that-is-long-enough" });
    expect((await deferred.sessions.readSession(cookieRequest(cookie)))?.data.name).toBe("Rin");
  });

  it("ignores a bind after the manager was created lazily", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("NODE_ENV", "development");
    const deferred = makeDeferred();
    const { setCookie } = await deferred.sessions.createSession({ name: "Rin" });
    deferred.bind({ SESSION_SECRET: "late-worker-secret-that-is-long-enough" });
    const cookie = setCookie.split(";")[0] as string;
    expect((await deferred.sessions.readSession(cookieRequest(cookie)))?.data.name).toBe("Rin");
  });

  it("fails loudly on first use in production without a secret, then recovers", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("NODE_ENV", "production");
    const deferred = makeDeferred();
    await expect(deferred.sessions.createSession({ name: "Rin" })).rejects.toThrow(
      "SESSION_SECRET must be set in production",
    );
    vi.stubEnv("SESSION_SECRET", "recovered-secret-value-that-is-long-enough");
    const { session } = await deferred.sessions.createSession({ name: "Rin" });
    expect(session.data.name).toBe("Rin");
  });

  it("exposes session and csrf requirements with their framework kinds", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("NODE_ENV", "development");
    const deferred = makeDeferred();
    const sessionRequirement = deferred.sessions.sessionRequirement();
    const csrfRequirement = deferred.sessions.csrfRequirement(sessionRequirement);
    expect(sessionRequirement.name).toBe("session");
    expect(sessionRequirement.kamskiKind).toBe("session");
    expect(sessionRequirement.dependsOn).toEqual([]);
    expect(csrfRequirement.name).toBe("csrf");
    expect(csrfRequirement.kamskiKind).toBe("csrf");
    expect(csrfRequirement.dependsOn).toEqual([sessionRequirement]);
    const anonymous = await sessionRequirement.resolve(new Request("http://localhost/"), {}, []);
    expect(anonymous.ok).toBe(false);
    if (!anonymous.ok) {
      expect(anonymous.response.status).toBe(401);
    }
    const { session, setCookie } = await deferred.sessions.createSession({ name: "Rin" });
    const cookie = setCookie.split(";")[0] as string;
    const resolved = await sessionRequirement.resolve(cookieRequest(cookie), {}, []);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) {
      throw new Error("expected the session requirement to resolve");
    }
    expect(resolved.value.data.name).toBe("Rin");
    const csrfRequest = cookieRequest(cookie);
    csrfRequest.headers.set("x-csrf-token", await deferred.sessions.issueCsrfToken(session.id));
    const csrf = await csrfRequirement.resolve(csrfRequest, {}, [resolved.value]);
    expect(csrf).toEqual({ ok: true, value: true });
    const missing = await csrfRequirement.resolve(cookieRequest(cookie), {}, [resolved.value]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.response.status).toBe(403);
    }
    await resolved.value.destroy();
    expect(await deferred.sessions.readSession(cookieRequest(cookie))).toBeNull();
  });
});

describe("password hashing", () => {
  it("hashes with PBKDF2 and verifies in constant time", async () => {
    const encoded = await hashPassword("correct horse");
    expect(encoded).toMatch(/^pbkdf2-sha256\$100000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(await verifyPassword("correct horse", encoded)).toBe(true);
    expect(await verifyPassword("wrong horse", encoded)).toBe(false);
    expect(await hashPassword("correct horse")).not.toBe(encoded);
  });

  it("rejects malformed stored hashes", async () => {
    expect(await verifyPassword("x", "not-a-hash")).toBe(false);
    expect(await verifyPassword("x", "argon2$100000$AAAA$BBBB")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2-sha256$abc$AAAA$BBBB")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2-sha256$0$AAAA$BBBB")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2-sha256$1000$!!!$BBBB")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2-sha256$1000$$")).toBe(false);
  });

  it("compares byte arrays of equal and different lengths", () => {
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1]), new Uint8Array([1, 0]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1, 0]), new Uint8Array([1]))).toBe(false);
  });

  it("stores the demo passwords as hashes that verify the published defaults", async () => {
    const defaults = new Map([
      ["admin@console.example", "harbor-light"],
      ["member@console.example", "paper-plane"],
      ["viewer@console.example", "window-seat"],
    ]);
    for (const user of users) {
      expect(user).not.toHaveProperty("password");
      expect(user.passwordHash).toMatch(/^pbkdf2-sha256\$100000\$/);
      expect(await verifyPassword(defaults.get(user.email) as string, user.passwordHash)).toBe(
        true,
      );
    }
  });
});

describe("verifyCredentialPassword", () => {
  it("verifies against the stored hash outside production", async () => {
    vi.stubEnv("DEMO_ADMIN_PASSWORD", "");
    vi.stubEnv("NODE_ENV", "development");
    const credential = {
      passwordEnv: "DEMO_ADMIN_PASSWORD",
      passwordHash: await hashPassword("stored"),
    };
    expect(await verifyCredentialPassword(credential, "stored", undefined)).toBe(true);
    expect(await verifyCredentialPassword(credential, "wrong", undefined)).toBe(false);
    expect(await verifyCredentialPassword(undefined, "stored", undefined)).toBe(false);
  });

  it("verifies against the environment override when one is set", async () => {
    const credential = {
      passwordEnv: "DEMO_ADMIN_PASSWORD",
      passwordHash: await hashPassword("stored"),
    };
    const env = { DEMO_ADMIN_PASSWORD: "override" };
    expect(await verifyCredentialPassword(credential, "override", env)).toBe(true);
    expect(await verifyCredentialPassword(credential, "stored", env)).toBe(false);
    vi.stubEnv("DEMO_ADMIN_PASSWORD", "process-override");
    expect(await verifyCredentialPassword(credential, "process-override", undefined)).toBe(true);
  });

  it("requires the password env var in production", async () => {
    const credential = {
      passwordEnv: "DEMO_ADMIN_PASSWORD",
      passwordHash: await hashPassword("stored"),
    };
    await expect(verifyCredentialPassword(credential, "stored", {})).rejects.toThrow(
      "DEMO_ADMIN_PASSWORD must be set in production",
    );
    vi.stubEnv("DEMO_ADMIN_PASSWORD", "");
    vi.stubEnv("NODE_ENV", "production");
    await expect(verifyCredentialPassword(credential, "stored", undefined)).rejects.toThrow(
      "DEMO_ADMIN_PASSWORD must be set in production",
    );
  });
});

describe("createLoginRateLimiter", () => {
  it("blocks after five failures for fifteen minutes", () => {
    const limiter = createLoginRateLimiter();
    const startedAt = 1_000_000;
    for (let attempt = 0; attempt < LOGIN_MAX_FAILURES; attempt += 1) {
      expect(limiter.check("user@example.com", startedAt)).toBe(0);
      limiter.recordFailure("user@example.com", startedAt);
    }
    expect(limiter.check("user@example.com", startedAt)).toBe(900);
    expect(limiter.check(" USER@example.com ", startedAt)).toBe(900);
    expect(limiter.check("other@example.com", startedAt)).toBe(0);
    expect(limiter.check("user@example.com", startedAt + LOGIN_WINDOW_MS - 1)).toBe(1);
    expect(limiter.check("user@example.com", startedAt + LOGIN_WINDOW_MS)).toBe(0);
    limiter.recordFailure("user@example.com", startedAt + LOGIN_WINDOW_MS);
    expect(limiter.check("user@example.com", startedAt + LOGIN_WINDOW_MS)).toBe(0);
  });

  it("clears the window on success", () => {
    const limiter = createLoginRateLimiter();
    for (let attempt = 0; attempt < LOGIN_MAX_FAILURES; attempt += 1) {
      limiter.recordFailure("user@example.com", 0);
    }
    expect(limiter.check("user@example.com", 0)).toBeGreaterThan(0);
    limiter.recordSuccess("User@Example.com");
    expect(limiter.check("user@example.com", 0)).toBe(0);
    limiter.recordSuccess("nobody@example.com");
  });

  it("bounds the number of tracked emails by evicting the oldest", () => {
    const limiter = createLoginRateLimiter();
    for (let index = 0; index < LOGIN_MAX_ENTRIES; index += 1) {
      limiter.recordFailure(`user-${index}@example.com`, 0);
    }
    limiter.recordFailure("new@example.com", 0);
    for (let attempt = 0; attempt < LOGIN_MAX_FAILURES - 1; attempt += 1) {
      limiter.recordFailure("user-0@example.com", 0);
    }
    expect(limiter.check("user-0@example.com", 0)).toBe(0);
    expect(limiter.check("new@example.com", 0)).toBe(0);
  });
});

describe("login rate limiting", () => {
  it("answers 429 with Retry-After after five failed attempts for one email", async () => {
    const app = makeApp();
    for (let attempt = 0; attempt < LOGIN_MAX_FAILURES; attempt += 1) {
      const response = await call(app, "POST", "/api/login", {
        body: { email: "admin@console.example", password: "wrong" },
      });
      expect(response.status).toBe(401);
    }
    const blocked = await call(app, "POST", "/api/login", {
      body: { email: "admin@console.example", password: "harbor-light" },
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    const other = await call(app, "POST", "/api/login", {
      body: { email: "member@console.example", password: "paper-plane" },
    });
    expect(other.status).toBe(200);
  });

  it("clears the failure window after a successful login", async () => {
    const app = makeApp();
    for (let round = 0; round < 2; round += 1) {
      for (let attempt = 0; attempt < LOGIN_MAX_FAILURES - 1; attempt += 1) {
        const response = await call(app, "POST", "/api/login", {
          body: { email: "admin@console.example", password: "wrong" },
        });
        expect(response.status).toBe(401);
      }
      const response = await call(app, "POST", "/api/login", {
        body: { email: "admin@console.example", password: "harbor-light" },
      });
      expect(response.status).toBe(200);
    }
  });

  it("logs in with the password from the process env when one is set", async () => {
    vi.stubEnv("DEMO_ADMIN_PASSWORD", "process-override-password");
    const app = makeApp();
    const demo = await call(app, "POST", "/api/login", {
      body: { email: "admin@console.example", password: "harbor-light" },
    });
    expect(demo.status).toBe(401);
    const override = await call(app, "POST", "/api/login", {
      body: { email: "admin@console.example", password: "process-override-password" },
    });
    expect(override.status).toBe(200);
  });
});

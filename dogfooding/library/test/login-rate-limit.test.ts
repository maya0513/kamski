import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLoginRateLimiter,
  LOGIN_MAX_ENTRIES,
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_MS,
} from "../server/login-rate-limit.ts";
import { call, makeApp } from "./helpers.ts";

afterEach(() => {
  vi.unstubAllEnvs();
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
        body: { email: "librarian@library.example", password: "wrong" },
      });
      expect(response.status).toBe(401);
    }
    const blocked = await call(app, "POST", "/api/login", {
      body: { email: "librarian@library.example", password: "quiet-stacks" },
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    const other = await call(app, "POST", "/api/login", {
      body: { email: "mina@library.example", password: "reading-card" },
    });
    expect(other.status).toBe(200);
  });

  it("clears the failure window after a successful login", async () => {
    const app = makeApp();
    for (let round = 0; round < 2; round += 1) {
      for (let attempt = 0; attempt < LOGIN_MAX_FAILURES - 1; attempt += 1) {
        const response = await call(app, "POST", "/api/login", {
          body: { email: "librarian@library.example", password: "wrong" },
        });
        expect(response.status).toBe(401);
      }
      const response = await call(app, "POST", "/api/login", {
        body: { email: "librarian@library.example", password: "quiet-stacks" },
      });
      expect(response.status).toBe(200);
    }
  });

  it("logs in with the password from the process env when one is set", async () => {
    vi.stubEnv("DEMO_LIBRARIAN_PASSWORD", "process-override-password");
    const app = makeApp();
    const demo = await call(app, "POST", "/api/login", {
      body: { email: "librarian@library.example", password: "quiet-stacks" },
    });
    expect(demo.status).toBe(401);
    const override = await call(app, "POST", "/api/login", {
      body: { email: "librarian@library.example", password: "process-override-password" },
    });
    expect(override.status).toBe(200);
  });
});

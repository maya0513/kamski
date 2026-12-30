import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";
import { definePasswordChangeEndpoint } from "./password-change-endpoints.ts";
import { definePasswordHasher } from "./password-hasher.ts";
import {
  definePasswordResetConfirmEndpoint,
  definePasswordResetRequestEndpoint,
  type PasswordResetRequestEndpointOptions,
} from "./password-reset-endpoints.ts";
import {
  assertCookieName,
  createVerifiedSessionId,
  resolveCookieNames,
} from "./session-cookies.ts";
import {
  assertRequirementPair,
  buildCsrfRequirement,
  buildSessionRequirement,
  CSRF_REQUIREMENT_OPENAPI,
} from "./session-requirements.ts";
import { capRemainingMsAt, resolveSlidingExpiration } from "./session-sliding.ts";
import { manager } from "./session.test-helpers.ts";

describe("cookie name validation", () => {
  it("throws a plain Error for a non-token string and a TypeError for a non-string", () => {
    expectPlainError(() => {
      assertCookieName("bad name");
    });
    expect(() => {
      assertCookieName("bad name");
    }).toThrow('cookie name "bad name" must be an RFC 6265 token');
    expectTypeError(() => {
      assertCookieName(1);
    });
    expect(() => {
      assertCookieName(1);
    }).toThrow("cookie name 1 must be an RFC 6265 token");
  });

  it("validates the declared CSRF cookie name as a token", () => {
    expect(() => resolveCookieNames({ csrfCookieName: "bad name" })).toThrow(
      'cookie name "bad name" must be an RFC 6265 token',
    );
  });

  it("only rejects __Host- at the start, in any case, when hostPrefix is declared", () => {
    expect(
      resolveCookieNames({
        cookieName: "x__host-session",
        csrfCookieName: "x__host-csrf",
        hostPrefix: true,
      }),
    ).toEqual({
      csrfCookieName: "__Host-x__host-csrf",
      sessionCookieName: "__Host-x__host-session",
    });
    for (const names of [
      { cookieName: "__HOST-session", csrfCookieName: "csrf" },
      { cookieName: "session", csrfCookieName: "__HOST-csrf" },
    ]) {
      expect(() => resolveCookieNames({ ...names, hostPrefix: true })).toThrow(
        "hostPrefix adds the __Host- prefix: declare cookieName and csrfCookieName without it",
      );
    }
  });

  it("only rejects __Host- and __Secure- at the start, in any case, for insecure cookies", () => {
    expect(
      resolveCookieNames({
        cookieName: "x__secure-session",
        csrfCookieName: "x__host-csrf",
        secure: false,
      }),
    ).toEqual({ csrfCookieName: "x__host-csrf", sessionCookieName: "x__secure-session" });
    for (const names of [
      { cookieName: "__SECURE-session", csrfCookieName: "csrf" },
      { cookieName: "session", csrfCookieName: "__HOST-csrf" },
    ]) {
      expect(() => resolveCookieNames({ ...names, secure: false })).toThrow(
        "__Host- and __Secure- cookie names require secure cookies",
      );
    }
  });

  it("verifies an uppercase session id and rejects a non-dot separator", async () => {
    const id = "ABCDEFAB-1234-4ABC-8DEF-1234567890AB",
      signature = "a".repeat(43),
      verify = createVerifiedSessionId("session", [async () => signature]);
    await expect(
      verify(
        new Request("http://localhost/", { headers: { cookie: `session=${id}.${signature}` } }),
      ),
    ).resolves.toBe(id);
    await expect(
      verify(
        new Request("http://localhost/", { headers: { cookie: `session=${id}x${signature}` } }),
      ),
    ).resolves.toBeNull();
  });
});

describe("session requirement declarations", () => {
  it("declares the CSRF header as required and names it on the requirement", () => {
    expect(CSRF_REQUIREMENT_OPENAPI.headerParameter).toEqual({
      name: "x-csrf-token",
      required: true,
    });
    const session = buildSessionRequirement("session", async () => ({
        ok: true,
        value: { data: {}, destroy: async () => {}, id: "id" },
      })),
      csrf = buildCsrfRequirement(session, "csrf", async () => ({ ok: true, value: true }));
    expect(csrf).toMatchObject({ kamskiCsrfCookieName: "csrf", kamskiHeaderName: "x-csrf-token" });
    expect(() => {
      assertRequirementPair(session, csrf, "subject");
    }).not.toThrow();
    const other = buildSessionRequirement("other", async () => ({
      ok: true,
      value: { data: {}, destroy: async () => {}, id: "id" },
    }));
    expect(() => {
      assertRequirementPair(other, csrf, "subject");
    }).toThrow(
      "subject instance mismatch: csrfRequirement must be bound to the declared sessionRequirement from the same session manager instance",
    );
  });
});

describe("sliding expiration validation", () => {
  it("names the missing ttlSeconds", () => {
    expect(() => resolveSlidingExpiration(true, -1)).toThrow(
      "slidingExpiration requires a positive ttlSeconds",
    );
    expect(() => resolveSlidingExpiration(true, undefined)).toThrow(
      "slidingExpiration requires a positive ttlSeconds",
    );
  });

  it("distinguishes numeric range errors from type errors", () => {
    const renewMessage =
        "slidingExpiration renewWithinSeconds must be greater than 0 and less than ttlSeconds",
      maxMessage = "slidingExpiration maxLifetimeSeconds must be greater than ttlSeconds";
    expectPlainError(() => resolveSlidingExpiration({ renewWithinSeconds: 0 }, 100));
    expect(() => resolveSlidingExpiration({ renewWithinSeconds: 0 }, 100)).toThrow(renewMessage);
    expectTypeError(() => resolveSlidingExpiration({ renewWithinSeconds: "x" as never }, 100));
    expect(() => resolveSlidingExpiration({ renewWithinSeconds: "x" as never }, 100)).toThrow(
      renewMessage,
    );
    expectPlainError(() => resolveSlidingExpiration({ maxLifetimeSeconds: 50 }, 100));
    expect(() => resolveSlidingExpiration({ maxLifetimeSeconds: 50 }, 100)).toThrow(maxMessage);
    expectTypeError(() => resolveSlidingExpiration({ maxLifetimeSeconds: "x" as never }, 100));
    expect(() => resolveSlidingExpiration({ maxLifetimeSeconds: "x" as never }, 100)).toThrow(
      maxMessage,
    );
  });

  it("reads a one-digit creation prefix before the dot", () => {
    expect(capRemainingMsAt("1.abc", 10_000, 1000)).toBe(9001);
    expect(capRemainingMsAt("12345", 10_000, 1000)).toBe(0);
  });
});

describe("password hasher option validation", () => {
  it("distinguishes string option values from non-string ones", () => {
    expectPlainError(() => definePasswordHasher({ algorithm: "x" as never }));
    expect(() => definePasswordHasher({ algorithm: "x" as never })).toThrow(
      'algorithm must be "pbkdf2-sha256"',
    );
    expectTypeError(() => definePasswordHasher({ algorithm: 1 as never }));
    expect(() => definePasswordHasher({ algorithm: 1 as never })).toThrow(
      'algorithm must be "pbkdf2-sha256"',
    );
    expectPlainError(() => definePasswordHasher({ transport: "bogus" as never }));
    expect(() => definePasswordHasher({ transport: "bogus" as never })).toThrow(
      'transport must be "node" or "workers"',
    );
    expectTypeError(() => definePasswordHasher({ transport: 1 as never }));
    expect(() => definePasswordHasher({ transport: 1 as never })).toThrow(
      'transport must be "node" or "workers"',
    );
  });

  it("awaits the dummy derivation for a malformed stored hash and names it on refusal", async () => {
    const deriveBits = vi
      .spyOn(crypto.subtle, "deriveBits")
      .mockRejectedValue(Object.assign(new Error("refused"), { name: "NotSupportedError" }));
    try {
      const hasher = definePasswordHasher({ iterations: 1 });
      await expect(hasher.verify("password", "not-a-hash")).rejects.toThrow(
        "password hasher dummy verification uses PBKDF2 with 1 iterations, which this runtime refused with NotSupportedError",
      );
    } finally {
      deriveBits.mockRestore();
    }
  });
});

describe("password endpoint declarations", () => {
  it("names the endpoint that must declare rate limits", () => {
    expect(() => definePasswordChangeEndpoint({} as never)).toThrow(
      "password change endpoint must declare at least one rate limit in rateLimits",
    );
    expect(() => definePasswordResetConfirmEndpoint({} as never)).toThrow(
      "password reset confirm endpoint must declare at least one rate limit in rateLimits",
    );
  });

  it("names the password change endpoint on a mismatched requirement pair", () => {
    const sessions = manager(),
      other = manager();
    expect(() =>
      definePasswordChangeEndpoint({
        csrfRequirement: other.csrfRequirement(other.sessionRequirement()),
        hashPassword: async (password) => `hash:${password}`,
        passwordPolicy: { maxLength: 128, minLength: 8 },
        rateLimits: [{ limit: 10, store: () => createMemoryRateLimitStore(), windowSeconds: 900 }],
        sessionRequirement: sessions.sessionRequirement(),
        store: () => ({}) as never,
        userId: () => "u-mina",
        verifyCurrentPassword: () => null,
      }),
    ).toThrow(
      "password change endpoint instance mismatch: csrfRequirement must be bound to the declared sessionRequirement from the same session manager instance",
    );
  });

  it("names the confirm endpoint on an invalid password policy", () => {
    expect(() =>
      definePasswordResetConfirmEndpoint({
        hashPassword: async (password) => `hash:${password}`,
        passwordPolicy: { maxLength: 128, minLength: 0 },
        rateLimits: [{ limit: 10, store: () => createMemoryRateLimitStore(), windowSeconds: 900 }],
        store: () => ({}) as never,
      }),
    ).toThrow(
      "password reset confirm endpoint passwordPolicy must declare integer lengths with 1 <= minLength <= maxLength",
    );
  });

  it("declares the invalid-token error schema on the confirm endpoint", () => {
    const endpoint = definePasswordResetConfirmEndpoint({
      hashPassword: async (password) => `hash:${password}`,
      passwordPolicy: { maxLength: 128, minLength: 8 },
      rateLimits: [{ limit: 10, store: () => createMemoryRateLimitStore(), windowSeconds: 900 }],
      store: () => ({}) as never,
    });
    expect(
      ((endpoint.errors[400] as { schema: unknown }).schema as { description?: unknown })
        .description,
    ).toEqual({ kind: "object", shape: { error: { kind: "literal", value: "invalid_token" } } });
  });

  it("names the missing site and still answers ok when afterIssue fails", async () => {
    const base: Omit<
      PasswordResetRequestEndpointOptions<unknown, { email: string; id: string }>,
      "site"
    > = {
      findUser: () => ({ email: "mina@example.com", id: "u-mina" }),
      mail: () => ({ body: "body", subject: "subject" }),
      rateLimits: [{ limit: 3, store: () => createMemoryRateLimitStore(), windowSeconds: 900 }],
      recipient: (user: { email: string }) => user.email,
      store: () =>
        ({
          atomicity: "transactional",
          issueReplacingPreviousAndEnqueueingMailAtomically: async () => {},
          redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async () => ({
            kind: "invalid",
          }),
          scope: "process",
        }) as never,
      userId: (user: { id: string }) => user.id,
    };
    const noSite = definePasswordResetRequestEndpoint({ ...base, site: () => undefined });
    await expect(noSite.handler({ body: { email: "mina@example.com" } }, {})).rejects.toThrow(
      "password reset request endpoint requires a site base URL: declare site(ctx) returning the app origin so reset links are never built from the request host",
    );
    const failing = definePasswordResetRequestEndpoint({
      ...base,
      afterIssue: () => {
        throw new Error("queue unavailable");
      },
      site: () => "https://example.com",
    });
    await expect(failing.handler({ body: { email: "mina@example.com" } }, {})).resolves.toEqual({
      ok: true,
    });
  });
});

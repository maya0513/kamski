import { describe, expect, it, vi } from "vitest";
import { MEMORY_JOB_DELAY_POLICY } from "@kamski-js/backend";
import { jobs } from "../server/jobs.ts";
import { drainOutbox, mailRetryDelayMs, MAX_MAIL_ATTEMPTS } from "../server/mail-outbox.ts";
import { hashResetToken, PASSWORD_RESET_TTL_MS } from "../server/password-reset.ts";
import { call, logIn, makeApp, type TestApp } from "./test-helpers.ts";

async function requestReset(app: TestApp, email: string): Promise<Response> {
  return call(app, "POST", "/api/password-reset/request", { body: { email } });
}

async function tokenFromOutbox(app: TestApp, index: number = 0): Promise<string> {
  const messages = await app.ctx.db.listOutbox();
  const message = messages[index];
  if (message === undefined) {
    throw new Error("expected an outbox message");
  }
  const match = /token=([A-Za-z0-9_-]+)/u.exec(message.body);
  if (match === null) {
    throw new Error("outbox message carries no reset token");
  }
  return match[1] as string;
}

async function confirmReset(
  app: TestApp,
  token: string,
  password: string,
  clientIp: string = "203.0.113.10",
): Promise<Response> {
  return call(app, "POST", "/api/password-reset/confirm", {
    body: { password, token },
    clientIp,
  });
}

describe("password reset request", () => {
  it("answers the same for known and unknown emails and only mails the known one", async () => {
    const known = makeApp();
    const knownResponse = await requestReset(known, "ren@corner-shop.example");
    expect(knownResponse.status).toBe(200);
    expect(await knownResponse.json()).toEqual({ ok: true });
    const messages = await known.ctx.db.listOutbox();
    expect(messages).toHaveLength(1);
    expect(messages[0]?.recipient).toBe("ren@corner-shop.example");
    expect(messages[0]?.subject).toBe("Reset your Corner Shop password");
    expect(messages[0]?.body).toContain("https://corner-shop.example/reset-password?token=");

    const unknown = makeApp();
    const unknownResponse = await requestReset(unknown, "nobody@corner-shop.example");
    expect(unknownResponse.status).toBe(200);
    expect(await unknownResponse.json()).toEqual({ ok: true });
    expect(await unknown.ctx.db.listOutbox()).toEqual([]);
  });

  it("answers the same for a malformed email as for an unknown one", async () => {
    const app = makeApp();
    const malformed = await requestReset(app, "not-an-email");
    expect(malformed.status).toBe(200);
    expect(await malformed.json()).toEqual({ ok: true });
    expect(await app.ctx.db.listOutbox()).toEqual([]);
  });

  it("fails instead of mailing a relative reset link when no site is declared", async () => {
    const app = makeApp(undefined, "203.0.113.10", { site: undefined });
    const response = await requestReset(app, "ren@corner-shop.example");
    expect(response.status).toBe(500);
    expect(await app.ctx.db.listOutbox()).toEqual([]);
  });

  it("matches the account email regardless of case and surrounding space", async () => {
    const app = makeApp();
    const response = await requestReset(app, " Ren@Corner-Shop.example ");
    expect(response.status).toBe(200);
    expect(await app.ctx.db.listOutbox()).toHaveLength(1);
    const login = await call(app, "POST", "/api/login", {
      body: { email: "REN@corner-shop.example", password: "basket" },
    });
    expect(login.status).toBe(200);
  });

  it("keeps the outbox record when enqueueing the drain job fails", async () => {
    const app = makeApp();
    app.ctx.jobQueue = {
      delayPolicy: MEMORY_JOB_DELAY_POLICY,
      enqueue: async () => {
        throw new Error("queue unavailable");
      },
    };
    const response = await requestReset(app, "ren@corner-shop.example");
    expect(response.status).toBe(200);
    const messages = await app.ctx.db.listOutbox();
    expect(messages).toHaveLength(1);
    expect(messages[0]?.status).toBe("pending");
    expect(messages[0]?.attempts).toBe(0);
  });

  it("rate limits requests per email without revealing whether the account exists", async () => {
    const app = makeApp();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await requestReset(app, "nobody@corner-shop.example");
      expect(response.status).toBe(200);
    }
    const blocked = await requestReset(app, "Nobody@corner-shop.example");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    const other = await requestReset(app, "someone-else@corner-shop.example");
    expect(other.status).toBe(200);
  });
});

describe("password reset confirm", () => {
  it("resets the password, revokes existing sessions, and burns the token", async () => {
    const app = makeApp();
    const first = await logIn(app, "ren@corner-shop.example", "basket");
    const second = await logIn(app, "ren@corner-shop.example", "basket");
    expect((await call(app, "GET", "/api/me", { cookie: first.cookie })).status).toBe(200);

    await requestReset(app, "ren@corner-shop.example");
    const token = await tokenFromOutbox(app);
    const confirmed = await confirmReset(app, token, "new-basket-password");
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toEqual({ ok: true });

    expect((await call(app, "GET", "/api/me", { cookie: first.cookie })).status).toBe(401);
    expect((await call(app, "GET", "/api/me", { cookie: second.cookie })).status).toBe(401);
    const oldLogin = await call(app, "POST", "/api/login", {
      body: { email: "ren@corner-shop.example", password: "basket" },
    });
    expect(oldLogin.status).toBe(401);
    const fresh = await logIn(app, "ren@corner-shop.example", "new-basket-password");
    expect((await call(app, "GET", "/api/me", { cookie: fresh.cookie })).status).toBe(200);
    expect((await app.ctx.db.credentialFor("u-ren"))?.authVersion).toBe(2);

    const reused = await confirmReset(app, token, "another-password");
    expect(reused.status).toBe(400);
    expect(await reused.json()).toEqual({ error: "invalid_token" });
  });

  it("revokes sessions again on a second reset and bumps the auth version", async () => {
    const app = makeApp();
    await requestReset(app, "ren@corner-shop.example");
    await confirmReset(app, await tokenFromOutbox(app), "second-password");
    const session = await logIn(app, "ren@corner-shop.example", "second-password");
    await requestReset(app, "ren@corner-shop.example");
    await confirmReset(app, await tokenFromOutbox(app, 1), "third-password");
    expect((await call(app, "GET", "/api/me", { cookie: session.cookie })).status).toBe(401);
    expect((await app.ctx.db.credentialFor("u-ren"))?.authVersion).toBe(3);
    const fresh = await logIn(app, "ren@corner-shop.example", "third-password");
    expect((await call(app, "GET", "/api/me", { cookie: fresh.cookie })).status).toBe(200);
  });

  it("supersedes an earlier token when a new reset is requested", async () => {
    const app = makeApp();
    await requestReset(app, "ren@corner-shop.example");
    const stale = await tokenFromOutbox(app, 0);
    await requestReset(app, "ren@corner-shop.example");
    const current = await tokenFromOutbox(app, 1);
    expect(current).not.toBe(stale);
    expect((await confirmReset(app, stale, "stale-password")).status).toBe(400);
    expect((await confirmReset(app, current, "current-password")).status).toBe(200);
  });

  it("rejects unknown and expired tokens with the same answer", async () => {
    const app = makeApp();
    const unknown = await confirmReset(app, "no-such-token", "whatever-password");
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "invalid_token" });

    const now = Date.now();
    await app.ctx.db.issuePasswordReset({
      body: "expired",
      expiresAt: now - 1,
      now: now - PASSWORD_RESET_TTL_MS,
      outboxId: "expired-outbox",
      recipient: "ren@corner-shop.example",
      subject: "Reset",
      tokenHash: await hashResetToken("expired-token"),
      userId: "u-ren",
    });
    const expired = await confirmReset(app, "expired-token", "whatever-password");
    expect(expired.status).toBe(400);
    expect(await expired.json()).toEqual({ error: "invalid_token" });
    expect(await app.ctx.db.credentialFor("u-ren")).toBeUndefined();
  });

  it("does not burn the token when the new password is too short", async () => {
    const app = makeApp();
    await requestReset(app, "ren@corner-shop.example");
    const token = await tokenFromOutbox(app);
    expect((await confirmReset(app, token, "short")).status).toBe(400);
    expect((await confirmReset(app, token, "long-enough-password")).status).toBe(200);
  });

  it("rate limits failed confirmations per client ip", async () => {
    const app = makeApp();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await confirmReset(app, "bad-token", "whatever-password", "203.0.113.7");
      expect(response.status).toBe(400);
    }
    const blocked = await confirmReset(app, "bad-token", "whatever-password", "203.0.113.7");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    const other = await confirmReset(app, "bad-token", "whatever-password", "203.0.113.8");
    expect(other.status).toBe(400);
  });

  it("rejects without a client ip instead of sharing an unknown bucket", async () => {
    const app = makeApp();
    await requestReset(app, "ren@corner-shop.example");
    const token = await tokenFromOutbox(app),
      withoutIp = await app.dispatch(
        new Request("http://localhost/api/password-reset/confirm", {
          body: JSON.stringify({ password: "new-basket-password", token }),
          headers: { "content-type": "application/json" },
          method: "POST",
        }),
      );
    expect(withoutIp.status).toBe(429);
    expect((await confirmReset(app, token, "new-basket-password")).status).toBe(200);
  });

  it("lets the reset password win over the demo password env override", async () => {
    const app = makeApp({
      DEMO_MEMBER_PASSWORD: "override-password",
      SESSION_SECRET: "password-reset-test-secret-that-is-long-enough",
    });
    await logIn(app, "ren@corner-shop.example", "override-password");
    await requestReset(app, "ren@corner-shop.example");
    await confirmReset(app, await tokenFromOutbox(app), "reset-password-value");
    const override = await call(app, "POST", "/api/login", {
      body: { email: "ren@corner-shop.example", password: "override-password" },
    });
    expect(override.status).toBe(401);
    await logIn(app, "ren@corner-shop.example", "reset-password-value");
  });

  it("rejects a session whose user no longer exists", async () => {
    const app = makeApp();
    const { setCookie } = await app.ctx.sessions.createSession({
      name: "Ghost",
      role: "member",
      userId: "u-ghost",
      version: 1,
    });
    const cookie = setCookie.split(";")[0] as string;
    expect((await call(app, "GET", "/api/me", { cookie })).status).toBe(401);
    const unknownLogin = await call(app, "POST", "/api/login", {
      body: { email: "nobody@corner-shop.example", password: "basket" },
    });
    expect(unknownLogin.status).toBe(401);
  });
});

describe("email outbox", () => {
  it("records a failed attempt with a retry time when no provider is configured", async () => {
    const app = makeApp();
    await requestReset(app, "ren@corner-shop.example");
    await vi.waitFor(async () => {
      const messages = await app.ctx.db.listOutbox();
      expect(messages[0]?.attempts).toBe(1);
    });
    const message = (await app.ctx.db.listOutbox())[0];
    expect(message?.status).toBe("pending");
    expect(message?.lastError).toBe("no mail provider is configured");
    expect(message?.sentAt).toBeNull();
    expect(message?.nextAttemptAt).toBeGreaterThanOrEqual(
      (message?.createdAt ?? 0) + mailRetryDelayMs(1),
    );
  });

  it("delivers through the drain job when a sender succeeds", async () => {
    const app = makeApp();
    const sent: string[] = [];
    app.ctx.sendMail = async (mail) => {
      sent.push(`${mail.recipient}:${mail.subject}`);
    };
    await requestReset(app, "ren@corner-shop.example");
    await vi.waitFor(async () => {
      const messages = await app.ctx.db.listOutbox();
      expect(messages[0]?.status).toBe("sent");
    });
    expect(sent).toEqual(["ren@corner-shop.example:Reset your Corner Shop password"]);
    const message = (await app.ctx.db.listOutbox())[0];
    expect(message?.attempts).toBe(1);
    expect(message?.lastError).toBeNull();
    expect(message?.nextAttemptAt).toBeNull();
    expect(message?.sentAt).not.toBeNull();
  });

  it("backs off between attempts and stops after the attempt budget", async () => {
    const app = makeApp();
    const now = Date.now();
    await app.ctx.db.issuePasswordReset({
      body: "body",
      expiresAt: now + PASSWORD_RESET_TTL_MS,
      now,
      outboxId: "retry-outbox",
      recipient: "ren@corner-shop.example",
      subject: "Reset",
      tokenHash: await hashResetToken("retry-token"),
      userId: "u-ren",
    });
    const failing = async (): Promise<void> => {
      throw "smtp unavailable";
    };
    let at = now;
    for (let attempt = 1; attempt <= MAX_MAIL_ATTEMPTS; attempt += 1) {
      const result = await drainOutbox(app.ctx.db, failing, at);
      expect(result).toEqual({ attempted: 1, failed: 1, sent: 0 });
      const message = (await app.ctx.db.listOutbox())[0];
      expect(message?.attempts).toBe(attempt);
      expect(message?.lastError).toBe("smtp unavailable");
      if (attempt < MAX_MAIL_ATTEMPTS) {
        expect(message?.status).toBe("pending");
        expect(message?.nextAttemptAt).toBe(at + mailRetryDelayMs(attempt));
        const early = await drainOutbox(app.ctx.db, failing, at);
        expect(early).toEqual({ attempted: 0, failed: 0, sent: 0 });
        at = message?.nextAttemptAt as number;
      } else {
        expect(message?.status).toBe("failed");
        expect(message?.nextAttemptAt).toBeNull();
      }
    }
    const after = await drainOutbox(app.ctx.db, failing, at + mailRetryDelayMs(10));
    expect(after).toEqual({ attempted: 0, failed: 0, sent: 0 });
    expect(mailRetryDelayMs(1)).toBe(60_000);
    expect(mailRetryDelayMs(10)).toBe(3_600_000);
  });

  it("drains due messages oldest first up to the limit through the job handler", async () => {
    const app = makeApp();
    const now = Date.now();
    for (const suffix of ["a", "b"]) {
      await app.ctx.db.issuePasswordReset({
        body: `body-${suffix}`,
        expiresAt: now + PASSWORD_RESET_TTL_MS,
        now,
        outboxId: `outbox-${suffix}`,
        recipient: "ren@corner-shop.example",
        subject: "Reset",
        tokenHash: await hashResetToken(`token-${suffix}`),
        userId: "u-ren",
      });
    }
    const limited = await drainOutbox(app.ctx.db, async () => {}, now, 1);
    expect(limited).toEqual({ attempted: 1, failed: 0, sent: 1 });
    app.ctx.sendMail = async () => {};
    await jobs.run(app.ctx, "deliverMail", null, { attempt: 1, id: "job-1" });
    const messages = await app.ctx.db.listOutbox();
    expect(messages.map((message) => message.status)).toEqual(["sent", "sent"]);
  });

  it("redeems a token hash exactly once at the store level", async () => {
    const app = makeApp();
    const now = Date.now();
    const tokenHash = await hashResetToken("store-token");
    await app.ctx.db.issuePasswordReset({
      body: "body",
      expiresAt: now + PASSWORD_RESET_TTL_MS,
      now,
      outboxId: "store-outbox",
      recipient: "ren@corner-shop.example",
      subject: "Reset",
      tokenHash,
      userId: "u-ren",
    });
    expect(await app.ctx.db.resetTokenUserId(tokenHash, now)).toBe("u-ren");
    const first = await app.ctx.db.redeemPasswordReset(tokenHash, "hash-1", now);
    expect(first).toEqual({ authVersion: 2, ok: true, userId: "u-ren" });
    const second = await app.ctx.db.redeemPasswordReset(tokenHash, "hash-2", now);
    expect(second).toEqual({ ok: false });
    expect(await app.ctx.db.resetTokenUserId(tokenHash, now)).toBeUndefined();
  });
});

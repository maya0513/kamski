import { describe, expect, it, vi } from "vitest";
import { MEMORY_JOB_DELAY_POLICY } from "@kamski-js/backend";
import { jobs } from "../server/jobs.ts";
import {
  hashPasswordResetToken,
  mailOutboxRetryDelayMs,
  relayMailOutbox,
  type MailSender,
} from "@kamski-js/stores";
import { mailOutboxPolicy } from "../server/account-policy.ts";
import { call, logIn, makeApp, type TestApp } from "./test-helpers.ts";

const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

async function issueReset(
  app: TestApp,
  input: { body: string; expiresAt: number; key: string; now: number; tokenHash: string },
): Promise<void> {
  await app.ctx.passwordReset.issueReplacingPreviousAndEnqueueingMailAtomically({
    expiresAt: input.expiresAt,
    mail: {
      body: input.body,
      idempotencyKey: input.key,
      recipient: "ren@corner-shop.example",
      subject: "Reset",
    },
    now: input.now,
    tokenHash: input.tokenHash,
    userId: "u-ren",
  });
}

async function drain(app: TestApp, send: MailSender, now: number, limit?: number) {
  return relayMailOutbox(app.ctx.mailOutbox, send, mailOutboxPolicy, {
    now,
    ...(limit === undefined ? {} : { limit }),
  });
}

async function requestReset(app: TestApp, email: string): Promise<Response> {
  return call(app, "POST", "/api/password-reset/request", { body: { email } });
}

async function tokenFromOutbox(app: TestApp, index: number = 0): Promise<string> {
  const messages = await app.ctx.mailOutbox.list();
  const message = messages[index];
  if (message === undefined) {
    throw new Error("expected an outbox message");
  }
  const match = /token=([A-Za-z0-9_-]+)/u.exec(message.body ?? "");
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
    const messages = await known.ctx.mailOutbox.list();
    expect(messages).toHaveLength(1);
    expect(messages[0]?.recipient).toBe("ren@corner-shop.example");
    expect(messages[0]?.subject).toBe("Reset your Corner Shop password");
    expect(messages[0]?.body).toContain("https://corner-shop.example/reset-password?token=");

    const unknown = makeApp();
    const unknownResponse = await requestReset(unknown, "nobody@corner-shop.example");
    expect(unknownResponse.status).toBe(200);
    expect(await unknownResponse.json()).toEqual({ ok: true });
    expect(await unknown.ctx.mailOutbox.list()).toEqual([]);
  });

  it("answers the same for a malformed email as for an unknown one", async () => {
    const app = makeApp();
    const malformed = await requestReset(app, "not-an-email");
    expect(malformed.status).toBe(200);
    expect(await malformed.json()).toEqual({ ok: true });
    expect(await app.ctx.mailOutbox.list()).toEqual([]);
  });

  it("fails instead of mailing a relative reset link when no site is declared", async () => {
    const app = makeApp(undefined, "203.0.113.10", { site: undefined });
    const response = await requestReset(app, "ren@corner-shop.example");
    expect(response.status).toBe(500);
    const unknown = await requestReset(app, "nobody@corner-shop.example");
    expect(unknown.status).toBe(500);
    expect(await app.ctx.mailOutbox.list()).toEqual([]);
  });

  it("matches the account email regardless of case and surrounding space", async () => {
    const app = makeApp();
    const response = await requestReset(app, " Ren@Corner-Shop.example ");
    expect(response.status).toBe(200);
    expect(await app.ctx.mailOutbox.list()).toHaveLength(1);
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
    const messages = await app.ctx.mailOutbox.list();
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
    await issueReset(app, {
      body: "expired",
      expiresAt: now - 1,
      key: "expired-outbox",
      now: now - PASSWORD_RESET_TTL_MS,
      tokenHash: await hashPasswordResetToken("expired-token"),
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
      const messages = await app.ctx.mailOutbox.list();
      expect(messages[0]?.attempts).toBe(1);
    });
    const message = (await app.ctx.mailOutbox.list())[0];
    expect(message?.status).toBe("pending");
    expect(message?.lastError).toBe("no mail provider is configured");
    expect(message?.sentAt).toBeNull();
    expect(message?.nextAttemptAt).toBeGreaterThanOrEqual(
      (message?.createdAt ?? 0) + mailOutboxRetryDelayMs(mailOutboxPolicy, 1),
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
      const messages = await app.ctx.mailOutbox.list();
      expect(messages[0]?.status).toBe("sent");
    });
    expect(sent).toEqual(["ren@corner-shop.example:Reset your Corner Shop password"]);
    const message = (await app.ctx.mailOutbox.list())[0];
    expect(message?.attempts).toBe(1);
    expect(message?.lastError).toBeNull();
    expect(message?.nextAttemptAt).toBeNull();
    expect(message?.sentAt).not.toBeNull();
    expect(message?.body).toBeNull();
  });

  it("backs off between attempts and stops after the attempt budget", async () => {
    const app = makeApp();
    const now = Date.now();
    await issueReset(app, {
      body: "body",
      expiresAt: now + PASSWORD_RESET_TTL_MS,
      key: "retry-outbox",
      now,
      tokenHash: await hashPasswordResetToken("retry-token"),
    });
    const failing = async (): Promise<void> => {
      throw "smtp unavailable";
    };
    let at = now;
    for (let attempt = 1; attempt <= mailOutboxPolicy.maxAttempts; attempt += 1) {
      const result = await drain(app, failing, at);
      expect(result).toEqual({
        attempted: 1,
        cancelled: 0,
        dead: attempt === mailOutboxPolicy.maxAttempts ? 1 : 0,
        failed: attempt === mailOutboxPolicy.maxAttempts ? 0 : 1,
        leaseLost: 0,
        sent: 0,
      });
      const message = (await app.ctx.mailOutbox.list())[0];
      expect(message?.attempts).toBe(attempt);
      expect(message?.lastError).toBe("smtp unavailable");
      if (attempt < mailOutboxPolicy.maxAttempts) {
        expect(message?.status).toBe("pending");
        expect(message?.nextAttemptAt).toBe(at + mailOutboxRetryDelayMs(mailOutboxPolicy, attempt));
        const early = await drain(app, failing, at);
        expect(early).toMatchObject({ attempted: 0, failed: 0, sent: 0 });
        at = message?.nextAttemptAt as number;
      } else {
        expect(message?.status).toBe("dead");
        expect(message?.body).toBeNull();
        expect(message?.nextAttemptAt).toBeNull();
      }
    }
    const after = await drain(app, failing, at + mailOutboxRetryDelayMs(mailOutboxPolicy, 10));
    expect(after).toMatchObject({ attempted: 0, failed: 0, sent: 0 });
    expect(mailOutboxRetryDelayMs(mailOutboxPolicy, 1)).toBe(60_000);
    expect(mailOutboxRetryDelayMs(mailOutboxPolicy, 10)).toBe(3_600_000);
  });

  it("drains due messages oldest first up to the limit through the job handler", async () => {
    const app = makeApp();
    const now = Date.now();
    for (const suffix of ["a", "b"]) {
      await issueReset(app, {
        body: `body-${suffix}`,
        expiresAt: now + PASSWORD_RESET_TTL_MS,
        key: `outbox-${suffix}`,
        now,
        tokenHash: await hashPasswordResetToken(`token-${suffix}`),
      });
    }
    const limited = await drain(app, async () => {}, now, 1);
    expect(limited).toMatchObject({ attempted: 1, failed: 0, sent: 1 });
    app.ctx.sendMail = async () => {};
    await jobs.run(app.ctx, "deliverMail", null, { attempt: 1, id: "job-1" });
    const messages = await app.ctx.mailOutbox.list();
    expect(messages.map((message) => message.status)).toEqual(["sent", "sent"]);
  });

  it("redeems a token hash exactly once at the store level", async () => {
    const app = makeApp();
    const now = Date.now();
    const tokenHash = await hashPasswordResetToken("store-token");
    await issueReset(app, {
      body: "body",
      expiresAt: now + PASSWORD_RESET_TTL_MS,
      key: "store-outbox",
      now,
      tokenHash,
    });
    const redeem = (passwordHash: string) =>
      app.ctx.passwordReset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
        now,
        passwordHash,
        tokenHash,
      });
    expect(await redeem("hash-1")).toEqual({ epoch: 2, kind: "redeemed", userId: "u-ren" });
    expect(await redeem("hash-2")).toEqual({ kind: "invalid" });
  });
});

import { hashPasswordResetToken } from "@kamski-js/stores";
import { describe, expect, it } from "vitest";
import { call, logIn, makeApp, type TestApp } from "./test-helpers.ts";

async function changePassword(
  app: TestApp,
  session: { cookie: string; csrf: string } | undefined,
  currentPassword: string,
  newPassword: string,
): Promise<Response> {
  return call(app, "POST", "/api/password-change", {
    body: { currentPassword, newPassword },
    ...(session === undefined ? {} : { cookie: session.cookie, csrf: session.csrf }),
  });
}

describe("password change", () => {
  it("changes a seed user's password, keeps the current session, and signs out the others", async () => {
    const app = makeApp(),
      first = await logIn(app, "ren@corner-shop.example", "basket"),
      second = await logIn(app, "ren@corner-shop.example", "basket"),
      now = Date.now();
    await app.ctx.passwordReset.issueReplacingPreviousAndEnqueueingMailAtomically({
      expiresAt: now + 60_000,
      mail: {
        body: "reset",
        idempotencyKey: "change-seed",
        recipient: "ren@corner-shop.example",
        subject: "Reset",
      },
      now,
      tokenHash: await hashPasswordResetToken("change-seed-token"),
      userId: "u-ren",
    });
    expect(await app.ctx.db.credentialFor("u-ren")).toBeUndefined();

    const changed = await changePassword(app, first, "basket", "new-basket-password");
    expect(changed.status).toBe(200);
    await expect(changed.json()).resolves.toEqual({ ok: true });

    const credential = await app.ctx.db.credentialFor("u-ren");
    expect(credential?.authVersion).toBe(2);
    expect(credential?.passwordHash.startsWith("pbkdf2-sha256$100000$")).toBe(true);
    expect((await call(app, "GET", "/api/me", { cookie: first.cookie })).status).toBe(200);
    expect((await call(app, "GET", "/api/me", { cookie: second.cookie })).status).toBe(401);
    expect(
      (
        await call(app, "POST", "/api/login", {
          body: { email: "ren@corner-shop.example", password: "basket" },
        })
      ).status,
    ).toBe(401);
    const fresh = await logIn(app, "ren@corner-shop.example", "new-basket-password");
    expect((await call(app, "GET", "/api/me", { cookie: fresh.cookie })).status).toBe(200);
    await expect(
      app.ctx.passwordReset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
        now: Date.now(),
        passwordHash: "hash-reset",
        tokenHash: await hashPasswordResetToken("change-seed-token"),
      }),
    ).resolves.toEqual({ kind: "invalid" });
  });

  it("rejects signed-out, CSRF-less, wrong-current, and short-new attempts without changing", async () => {
    const app = makeApp(),
      session = await logIn(app, "ren@corner-shop.example", "basket");
    expect(
      (await changePassword(makeApp(), undefined, "basket", "new-basket-password")).status,
    ).toBe(401);
    expect(
      (
        await call(app, "POST", "/api/password-change", {
          body: { currentPassword: "basket", newPassword: "new-basket-password" },
          cookie: session.cookie,
        })
      ).status,
    ).toBe(403);
    const wrong = await changePassword(app, session, "not-basket", "new-basket-password");
    expect(wrong.status).toBe(400);
    await expect(wrong.json()).resolves.toEqual({ error: "invalid_current_password" });
    expect((await changePassword(app, session, "basket", "short")).status).toBe(400);
    expect(await app.ctx.db.credentialFor("u-ren")).toBeUndefined();
    const still = await logIn(app, "ren@corner-shop.example", "basket");
    expect((await call(app, "GET", "/api/me", { cookie: still.cookie })).status).toBe(200);
  });

  it("changes again from the stored credential", async () => {
    const app = makeApp(),
      session = await logIn(app, "ren@corner-shop.example", "basket");
    expect((await changePassword(app, session, "basket", "second-password")).status).toBe(200);
    expect((await changePassword(app, session, "basket", "third-password")).status).toBe(400);
    expect((await changePassword(app, session, "second-password", "third-password")).status).toBe(
      200,
    );
    expect((await app.ctx.db.credentialFor("u-ren"))?.authVersion).toBe(3);
    expect((await call(app, "GET", "/api/me", { cookie: session.cookie })).status).toBe(200);
    const fresh = await logIn(app, "ren@corner-shop.example", "third-password");
    expect((await call(app, "GET", "/api/me", { cookie: fresh.cookie })).status).toBe(200);
  });
});

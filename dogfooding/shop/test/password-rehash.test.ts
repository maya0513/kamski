import { describe, expect, it } from "vitest";
import { definePasswordHasher } from "@kamski-js/auth";
import { hashPasswordResetToken } from "@kamski-js/stores";
import { passwordHasher } from "../server/passwords.ts";
import { call, logIn, makeApp, type TestApp } from "./test-helpers.ts";

async function seedWeakerCredential(app: TestApp): Promise<string> {
  const weaker = definePasswordHasher({ iterations: 1000 });
  const passwordHash = await weaker.hash("basket");
  const now = Date.now();
  await app.ctx.passwordReset.issueReplacingPreviousAndEnqueueingMailAtomically({
    expiresAt: now + 60_000,
    mail: {
      body: "reset",
      idempotencyKey: "rehash-seed",
      recipient: "ren@corner-shop.example",
      subject: "Reset",
    },
    now,
    tokenHash: await hashPasswordResetToken("rehash-seed-token"),
    userId: "u-ren",
  });
  const redeemed =
    await app.ctx.passwordReset.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
      now,
      passwordHash,
      tokenHash: await hashPasswordResetToken("rehash-seed-token"),
    });
  expect(redeemed).toEqual({ epoch: 2, kind: "redeemed", userId: "u-ren" });
  return passwordHash;
}

describe("password rehash on login", () => {
  it("rotates a weaker stored hash at the declared iterations without bumping the epoch", async () => {
    const app = makeApp();
    const weakerHash = await seedWeakerCredential(app);
    expect(passwordHasher.needsRehash(weakerHash)).toBe(true);

    const session = await logIn(app, "ren@corner-shop.example", "basket");
    expect((await call(app, "GET", "/api/me", { cookie: session.cookie })).status).toBe(200);

    const credential = await app.ctx.db.credentialFor("u-ren");
    expect(credential?.authVersion).toBe(2);
    expect(credential?.passwordHash).not.toBe(weakerHash);
    expect(credential?.passwordHash.startsWith("pbkdf2-sha256$100000$")).toBe(true);
    expect(passwordHasher.needsRehash(credential?.passwordHash as string)).toBe(false);
    expect(await passwordHasher.verify("basket", credential?.passwordHash as string)).toBe(true);

    const again = await logIn(app, "ren@corner-shop.example", "basket");
    expect((await call(app, "GET", "/api/me", { cookie: again.cookie })).status).toBe(200);
    expect((await app.ctx.db.credentialFor("u-ren"))?.passwordHash).toBe(credential?.passwordHash);
  });

  it("does not rehash after a failed login", async () => {
    const app = makeApp();
    const weakerHash = await seedWeakerCredential(app);
    const failed = await call(app, "POST", "/api/login", {
      body: { email: "ren@corner-shop.example", password: "wrong-basket" },
    });
    expect(failed.status).toBe(401);
    expect((await app.ctx.db.credentialFor("u-ren"))?.passwordHash).toBe(weakerHash);
  });

  it("replaces a stored hash only while it still matches the verified one", async () => {
    const app = makeApp();
    const weakerHash = await seedWeakerCredential(app);
    await expect(
      app.ctx.db.replacePasswordHash("u-ren", "not-the-stored-hash", "replacement"),
    ).resolves.toBe(false);
    expect((await app.ctx.db.credentialFor("u-ren"))?.passwordHash).toBe(weakerHash);
    await expect(app.ctx.db.replacePasswordHash("u-ren", weakerHash, "replacement")).resolves.toBe(
      true,
    );
    expect((await app.ctx.db.credentialFor("u-ren"))?.passwordHash).toBe("replacement");
    await expect(
      app.ctx.db.replacePasswordHash("u-unknown", weakerHash, "replacement"),
    ).resolves.toBe(false);
  });
});

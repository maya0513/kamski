import { describe, expect, it } from "vitest";
import { call, logIn, makeApp, type TestApp } from "./test-helpers.ts";

async function requestReset(app: TestApp, email: string): Promise<Response> {
  return call(app, "POST", "/api/password-reset/request", { body: { email } });
}

async function tokenFromOutbox(app: TestApp): Promise<string> {
  const messages = await app.ctx.mailOutbox.list();
  const message = messages[0];
  if (message === undefined) {
    throw new Error("expected an outbox message");
  }
  const match = /token=([A-Za-z0-9_-]+)/u.exec(message.body ?? "");
  if (match === null) {
    throw new Error("outbox message carries no reset token");
  }
  return match[1] as string;
}

async function confirmReset(app: TestApp, token: string, password: string): Promise<Response> {
  return call(app, "POST", "/api/password-reset/confirm", { body: { password, token } });
}

describe("password reset with a bound worker env", () => {
  it("lets the reset password win over the demo password env override", async () => {
    const app = makeApp({
      DEMO_MEMBER_PASSWORD: "override-password",
      PAYMENT_WEBHOOK_SECRET: "password-reset-payment-secret-that-is-long",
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
});

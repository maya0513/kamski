// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PasswordResetConfirmForm } from "../islands/PasswordResetConfirmForm.tsx";
import { PasswordResetRequestForm } from "../islands/PasswordResetRequestForm.tsx";
import { clearCookies, flush, installFetch, mount, setValue } from "./dom-helpers.ts";
import { call, makeApp } from "./test-helpers.ts";

beforeEach(() => {
  clearCookies();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  for (const button of container.querySelectorAll("button")) {
    if (button.textContent?.trim() === text) {
      return button;
    }
  }
  throw new Error(`no button with text ${text}`);
}

function inputByName(container: HTMLElement, name: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (input === null) {
    throw new Error(`no input named ${name}`);
  }
  return input;
}

describe("PasswordResetRequestForm island", () => {
  it("requests a reset link and answers without revealing the account", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<PasswordResetRequestForm />);
    await flush();
    setValue(inputByName(container, "email"), "ren@corner-shop.example");
    await flush();
    buttonByText(container, "Email me a reset link").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain(
        "If an account exists for that email, a reset link is on its way.",
      );
    });
    expect(await app.ctx.mailOutbox.list()).toHaveLength(1);
  });

  it("reports a failed request", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<PasswordResetRequestForm />);
    await flush();
    setValue(inputByName(container, "email"), "x");
    await flush();
    buttonByText(container, "Email me a reset link").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain(
        "The request could not be sent. Wait a moment and try again.",
      );
    });
  });
});

describe("PasswordResetConfirmForm island", () => {
  it("sets the new password and links back to sign in", async () => {
    const app = makeApp(undefined, "203.0.113.10");
    installFetch(app);
    await call(app, "POST", "/api/password-reset/request", {
      body: { email: "ren@corner-shop.example" },
    });
    const message = (await app.ctx.mailOutbox.list())[0];
    const token = /token=([A-Za-z0-9_-]+)/u.exec(message?.body ?? "")?.[1] as string;
    const { container } = mount(<PasswordResetConfirmForm token={token} />);
    await flush();
    setValue(inputByName(container, "password"), "island-password");
    await flush();
    buttonByText(container, "Set new password").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Your password has been reset.");
    });
    expect(container.querySelector('a[href="/login"]')?.textContent).toContain(
      "Sign in with your new password",
    );
    const login = await call(app, "POST", "/api/login", {
      body: { email: "ren@corner-shop.example", password: "island-password" },
    });
    expect(login.status).toBe(200);
  });

  it("reports an invalid or expired link", async () => {
    const app = makeApp(undefined, "203.0.113.10");
    installFetch(app);
    const { container } = mount(<PasswordResetConfirmForm token="bad-token" />);
    await flush();
    setValue(inputByName(container, "password"), "island-password");
    await flush();
    buttonByText(container, "Set new password").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain(
        "That reset link is invalid or has expired, or the password is too short.",
      );
    });
    expect(container.querySelector('a[href="/login"]')).toBeNull();
  });
});

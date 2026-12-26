// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PasswordChangeForm } from "../islands/PasswordChangeForm.tsx";
import { clearCookies, flush, installFetch, mount, setValue } from "./dom-helpers.ts";
import { call, makeApp } from "./test-helpers.ts";

beforeEach(() => {
  clearCookies();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function inputByName(container: HTMLElement, name: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (input === null) {
    throw new Error(`no input named ${name}`);
  }
  return input;
}

async function submit(
  container: HTMLElement,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  setValue(inputByName(container, "currentPassword"), currentPassword);
  setValue(inputByName(container, "newPassword"), newPassword);
  await flush();
  container.querySelector("button")?.click();
}

describe("PasswordChangeForm island", () => {
  it("changes the signed-in user's password", async () => {
    const app = makeApp(),
      jar = installFetch(app);
    await jar.fetchStub("/api/login", {
      body: JSON.stringify({ email: "ren@corner-shop.example", password: "basket" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const { container } = mount(<PasswordChangeForm />);
    await flush();
    await submit(container, "basket", "island-password");
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Your password has been changed.");
    });
    const login = await call(app, "POST", "/api/login", {
      body: { email: "ren@corner-shop.example", password: "island-password" },
    });
    expect(login.status).toBe(200);
  });

  it("reports a wrong current password", async () => {
    const app = makeApp(),
      jar = installFetch(app);
    await jar.fetchStub("/api/login", {
      body: JSON.stringify({ email: "ren@corner-shop.example", password: "basket" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const { container } = mount(<PasswordChangeForm />);
    await flush();
    await submit(container, "not-basket", "island-password");
    await vi.waitFor(() => {
      expect(container.textContent).toContain("The current password is incorrect");
    });
    expect(await app.ctx.db.credentialFor("u-ren")).toBeUndefined();
  });
});

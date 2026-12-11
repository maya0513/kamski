import { expect, type Page } from "@playwright/test";

export const origins = {
  articles: "http://127.0.0.1:8911",
  catalog: "http://127.0.0.1:8912",
  shop: "http://127.0.0.1:8913",
  live: "http://127.0.0.1:8914",
  upload: "http://127.0.0.1:8915",
  admin: "http://127.0.0.1:8916",
  attacker: "http://127.0.0.1:8921",
} as const;

export async function signIn(
  page: Page,
  origin: string,
  email: string,
  password: string,
): Promise<void> {
  await page.goto(`${origin}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("status")).toContainText("Signed in as");
}

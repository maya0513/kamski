import { expect, type Page } from "@playwright/test";
import { origins } from "../playwright.config.ts";

export { origins };

export const accounts = {
  admin: { email: "admin@console.example", password: "harbor-light" },
  shop: { email: "mina@corner-shop.example", password: "awning" },
  upload: { email: "editor@photodesk.example", password: "darkroom" },
  library: { email: "mina@library.example", password: "reading-card" },
  halls: { email: "mina@halls.example", password: "willow-branch" },
} as const;

export async function fillSignInForm(
  page: Page,
  account: { email: string; password: string },
): Promise<void> {
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function signIn(
  page: Page,
  origin: string,
  account: { email: string; password: string },
): Promise<void> {
  await page.goto(`${origin}/login`);
  await expect(page.getByLabel("Email")).toBeVisible();
  await fillSignInForm(page, account);
  await expect(page.getByRole("status")).toContainText("Signed in as");
}

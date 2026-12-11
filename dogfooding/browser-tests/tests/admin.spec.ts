import { expect, test } from "@playwright/test";
import { origins, signIn } from "./support.ts";

test("admin refuses a cross-origin form post to cache invalidation", async ({ page }) => {
  await signIn(page, origins.admin, "admin@console.example", "harbor-light");
  await page.goto(`${origins.attacker}/`);
  const responsePromise = page.waitForResponse((response) =>
    response.url().includes("/api/admin/cache/invalidate"),
  );
  await page.getByRole("button", { name: "Submit cross-origin form" }).click();
  const response = await responsePromise;
  expect([401, 403]).toContain(response.status());
  await expect(page.locator("body")).toContainText(/csrf_failed|unauthorized/);
});

test("admin invalidates a cache tag from the dashboard UI", async ({ page }) => {
  await signIn(page, origins.admin, "admin@console.example", "harbor-light");
  await page.goto(`${origins.admin}/admin`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Admin dashboard" })).toBeVisible();
  await page.getByRole("button", { name: "Invalidate tag" }).click();
  await expect(page.getByRole("status")).toContainText(
    'Cache tag "console-status" invalidated.',
  );
});

test("admin sends anonymous visitors from the dashboard to sign-in", async ({ page }) => {
  await page.goto(`${origins.admin}/admin`);
  await expect(page).toHaveURL(`${origins.admin}/login`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

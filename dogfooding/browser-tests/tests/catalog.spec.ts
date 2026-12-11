import { expect, test } from "@playwright/test";
import { origins } from "./support.ts";

test("catalog filter island hydrates and queries through the typed client", async ({ page }) => {
  await page.goto(`${origins.catalog}/products`, { waitUntil: "networkidle" });
  await expect(page.getByRole("link", { name: "Oak desk lamp" })).toBeVisible();
  await page.getByLabel("kitchen").check();
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: "Cast iron skillet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Oak desk lamp" })).toHaveCount(0);
  await expect(page.getByText(/^\d+ products? shown$/)).toBeVisible();
});

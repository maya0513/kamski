import { expect, test } from "@playwright/test";
import { origins } from "./support.ts";

test("articles navigates on the client without a full reload", async ({ page }) => {
  await page.goto(`${origins.articles}/`);
  await expect(page.getByRole("link", { name: "Browse them all" })).toBeVisible();
  await page.evaluate(() => {
    Reflect.set(window, "kamskiBrowserMarker", "still-here");
  });
  await page.getByRole("link", { name: "Browse them all" }).click();
  await expect(page).toHaveURL(`${origins.articles}/articles`);
  await expect(page.getByRole("heading", { name: "Articles" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "kamskiBrowserMarker")))
    .toBe("still-here");
});

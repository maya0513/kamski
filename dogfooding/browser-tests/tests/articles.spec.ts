import { expect, test } from "@playwright/test";
import { origins } from "./support.ts";

test("articles navigates on the client without a full reload", async ({ page }) => {
  await page.goto(`${origins.articles}/`);
  await expect(page.getByRole("link", { name: "Browse the articles" })).toBeVisible();
  await page.evaluate(() => {
    Reflect.set(window, "kamskiBrowserMarker", "still-here");
  });
  await page.getByRole("link", { name: "Browse the articles" }).click();
  await expect(page).toHaveURL(`${origins.articles}/articles`);
  await expect(page.getByRole("heading", { name: "Articles" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "kamskiBrowserMarker")))
    .toBe("still-here");
});

test("articles switches language through the layout link", async ({ page }) => {
  await page.goto(`${origins.articles}/articles/reading-a-riverbank`);
  await expect(page.getByRole("heading", { name: "Reading a riverbank" })).toBeVisible();
  await page.evaluate(() => {
    Reflect.set(window, "kamskiBrowserMarker", "still-here");
  });
  await page.getByRole("link", { name: "日本語" }).click();
  await expect(page).toHaveURL(`${origins.articles}/ja/articles/reading-a-riverbank`);
  await expect(page.getByRole("heading", { name: "川岸を読む" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.lang))
    .toBe("ja");
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "kamskiBrowserMarker")))
    .toBe("still-here");
  await page.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(`${origins.articles}/articles/reading-a-riverbank`);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.lang))
    .toBe("en");
});

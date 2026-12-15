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

test("articles offers AVIF, structured data, and an offline-capable PWA", async ({ page, context }) => {
  await page.goto(`${origins.articles}/`);
  const avifSource = page.locator('source[type="image/avif"]').first();
  await expect(avifSource).toHaveCount(1);
  await page.goto(`${origins.articles}/articles/counting-rings-in-a-fallen-oak/`);
  const structured = page.locator('script[type="application/ld+json"]');
  await expect(structured).toHaveCount(1);
  expect(await structured.textContent()).toContain('"@type":"Article"');
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.goto(`${origins.articles}/articles/counting-rings-in-a-fallen-oak/`);
  await expect(page.getByRole("heading", { name: /Counting rings/ })).toBeVisible();
  await context.setOffline(false);
});

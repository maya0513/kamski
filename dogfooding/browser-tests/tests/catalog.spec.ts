import { expect, test } from "@playwright/test";
import { origins } from "./support.ts";

test("catalog filter island hydrates and queries through the typed client", async ({ page }) => {
  await page.goto(`${origins.catalog}/products`);
  await expect(page.getByRole("link", { name: "Oak desk lamp" })).toBeVisible();
  await page.getByLabel("kitchen").check();
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: "Cast iron skillet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Oak desk lamp" })).toHaveCount(0);
  await expect(page.getByText(/^\d+ products? found, \d+ shown$/)).toBeVisible();
});

test("catalog browse hierarchy navigates through the rest route", async ({ page }) => {
  await page.goto(`${origins.catalog}/browse`);
  await expect(page.getByRole("heading", { name: "Browse the catalog" })).toBeVisible();
  await page.getByRole("link", { name: "Kitchen", exact: true }).click();
  await expect(page).toHaveURL(`${origins.catalog}/browse/kitchen`);
  await page.getByRole("link", { name: "Cookware", exact: true }).click();
  await expect(page).toHaveURL(`${origins.catalog}/browse/kitchen/cookware`);
  await expect(page.getByRole("heading", { name: "Cookware" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See every product in Cookware" })).toBeVisible();
});

test("catalog stock alert form works without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${origins.catalog}/products/glass-carafe`);
  await page.getByLabel("Email for a restock alert").fill("mina@example.com");
  await page.getByRole("button", { name: "Notify me" }).click();
  await expect(page).toHaveURL(`${origins.catalog}/products/glass-carafe`);
  await expect(page.getByRole("heading", { name: "Glass carafe" })).toBeVisible();
  await context.close();
});

test("catalog prefetches the products page on link intent and reuses it", async ({ page }) => {
  const navigationRequests: string[] = [];
  page.on("request", (request) => {
    if (request.headers()["x-kamski-navigation"] === "1") {
      navigationRequests.push(new URL(request.url()).pathname);
    }
  });
  await page.goto(`${origins.catalog}/`);
  const link = page.getByRole("link", { name: "Products", exact: true });
  await link.hover();
  await expect.poll(() => navigationRequests).toEqual(["/products"]);
  await link.click();
  await expect(page).toHaveURL(`${origins.catalog}/products`);
  await expect(page.getByRole("heading", { name: "Product catalog" })).toBeVisible();
  expect(navigationRequests).toEqual(["/products"]);
});

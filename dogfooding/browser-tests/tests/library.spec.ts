import { expect, test } from "@playwright/test";
import { accounts, origins, signIn } from "./support.ts";

test("library sends anonymous visitors from my loans to sign-in", async ({ page }) => {
  await page.goto(`${origins.library}/account`);
  await expect(page).toHaveURL(`${origins.library}/login?next=%2Faccount`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("library member signs in and borrows from the book page island", async ({ page }) => {
  await signIn(page, origins.library, accounts.library);
  await page.goto(`${origins.library}/books/pond-life`);
  await expect(page.getByRole("heading", { name: "Pond Life" })).toBeVisible();
  await page.getByRole("button", { name: "Borrow this book" }).click();
  await expect(page.getByRole("status")).toContainText(/Borrowed\. Due back on \d{4}-\d{2}-\d{2}\./u);
  await page.goto(`${origins.library}/account`);
  await expect(page.getByRole("link", { name: "Pond Life" })).toBeVisible();
});

test("library navigates on the client without a full reload", async ({ page }) => {
  await page.goto(`${origins.library}/`);
  await page.evaluate(() => {
    Reflect.set(window, "kamskiBrowserMarker", "still-here");
  });
  await page.getByRole("link", { name: "Browse the full catalog" }).click();
  await expect(page).toHaveURL(`${origins.library}/books`);
  await expect(page.getByRole("heading", { name: "Books" })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "kamskiBrowserMarker")))
    .toBe("still-here");
});

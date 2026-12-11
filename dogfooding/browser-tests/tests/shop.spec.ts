import { expect, test } from "@playwright/test";
import { origins, signIn } from "./support.ts";

test("shop add-to-cart updates the cart widget through shared state", async ({ page }) => {
  await page.goto(`${origins.shop}/products/canvas-tote`, { waitUntil: "networkidle" });
  await expect(page.getByRole("link", { name: "Cart" })).toHaveText("Cart (0)");
  await page.getByRole("button", { name: "Add Canvas tote bag to cart" }).click();
  await expect(page.getByRole("link", { name: "Cart" })).toHaveText("Cart (1)");
});

test("shop checkout shows per-field errors from the declared form", async ({ page }) => {
  await signIn(page, origins.shop, "mina@corner-shop.example", "awning");
  await page.goto(`${origins.shop}/products/canvas-tote`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Add Canvas tote bag to cart" }).click();
  await expect(page.getByRole("link", { name: "Cart" })).toHaveText("Cart (1)");
  await page.goto(`${origins.shop}/cart`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.locator('[data-kamski-error-for="name"]')).not.toHaveText("");
  await expect(page.locator('[data-kamski-error-for="address"]')).not.toHaveText("");
});

test("shop session cookie carries Secure, HttpOnly and SameSite in the browser store", async ({
  context,
  page,
}) => {
  await signIn(page, origins.shop, "mina@corner-shop.example", "awning");
  const cookies = await context.cookies(origins.shop);
  const session = cookies.find((cookie) => cookie.name === "corner_shop_session");
  expect(session).toBeDefined();
  expect(session?.secure).toBe(true);
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe("Lax");
});

test("shop session survives a reload and ends at sign-out", async ({ page }) => {
  await signIn(page, origins.shop, "mina@corner-shop.example", "awning");
  await page.goto(`${origins.shop}/account`, { waitUntil: "networkidle" });
  await expect(page.getByText(/Signed in as Mina Sato/)).toBeVisible();
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByText(/Signed in as Mina Sato/)).toBeVisible();
  await page.goto(`${origins.shop}/login`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("status")).toContainText("Signed out.");
  await page.goto(`${origins.shop}/account`);
  await expect(page).toHaveURL(`${origins.shop}/login`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

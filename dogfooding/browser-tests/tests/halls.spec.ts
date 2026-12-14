import { expect, test } from "@playwright/test";
import { accounts, origins } from "./support.ts";

test("halls spa renders in the browser and moves without a document reload", async ({ page }) => {
  await page.goto(`${origins.halls}/app/halls`);
  await expect(page.getByRole("link", { name: "Willow Hall" })).toBeVisible();
  await expect(page).toHaveTitle("Halls");
  await page.evaluate(() => {
    (globalThis as { spaMarker?: string }).spaMarker = "still-here";
  });
  await page.getByRole("link", { name: "Willow Hall" }).click();
  await expect(page.getByRole("heading", { name: "Willow Hall" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Willow Hall" })).toBeFocused();
  await expect(page).toHaveURL(`${origins.halls}/app/halls/willow`);
  await expect(page).toHaveTitle("Willow Hall");
  const marker = await page.evaluate(
    () => (globalThis as { spaMarker?: string }).spaMarker,
  );
  expect(marker).toBe("still-here");
  await page.goBack();
  await expect(page.getByRole("link", { name: "Maple Hall" })).toBeVisible();
  await expect(page).toHaveURL(`${origins.halls}/app/halls`);
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Willow Hall" })).toBeVisible();
});

test("halls deep link serves the shell and an unknown app path answers 404", async ({ page }) => {
  const response = await page.goto(`${origins.halls}/app/halls/cedar`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Cedar Room" })).toBeVisible();
  const missing = await page.goto(`${origins.halls}/app/unknown`);
  expect(missing?.status()).toBe(404);
  await expect(page.getByText("404 — no such hall")).toBeVisible();
  const unknownHall = await page.goto(`${origins.halls}/app/halls/teapot`);
  expect(unknownHall?.status()).toBe(200);
  await expect(page.getByText("404 — no such hall")).toBeVisible();
});

test("halls booking flow signs in, books, and cancels inside the spa", async ({ page }) => {
  await page.goto(`${origins.halls}/login`);
  await page.getByLabel("Email").fill(accounts.halls.email);
  await page.getByLabel("Password").fill(accounts.halls.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: "Willow Hall" })).toBeVisible();
  await page.getByRole("link", { name: "Cedar Room" }).click();
  await expect(page.getByRole("heading", { name: "Cedar Room" })).toBeVisible();
  await page.getByLabel("Date").fill("2027-04-03");
  await page.getByLabel("Purpose").fill("Browser test circle");
  await page.getByRole("button", { name: "Book this hall" }).click();
  await expect(page.getByRole("heading", { name: "Browser test circle" })).toBeVisible();
  await expect(page.getByText("Status: confirmed")).toBeVisible();
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.getByText("This booking is cancelled.")).toBeVisible();
  await page.getByRole("link", { name: "My bookings" }).last().click();
  await expect(page.getByRole("link", { name: "Browser test circle" })).toBeVisible();
});

test("halls bookings redirect to login without a session", async ({ page }) => {
  await page.goto(`${origins.halls}/app/bookings`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page).toHaveURL(`${origins.halls}/login?next=%2Fapp%2Fbookings`);
});

test("halls deep link returns through login to the original page", async ({ page }) => {
  await page.goto(`${origins.halls}/app/bookings/booking-1`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page).toHaveURL(
    `${origins.halls}/login?next=%2Fapp%2Fbookings%2Fbooking-1`,
  );
  await page.getByLabel("Email").fill(accounts.halls.email);
  await page.getByLabel("Password").fill(accounts.halls.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${origins.halls}/app/bookings/booking-1`);
  await expect(page.getByRole("heading", { name: "Neighborhood meeting" })).toBeVisible();
});

test("halls expired session offers sign-in again from the booking form", async ({
  context,
  page,
}) => {
  await page.goto(`${origins.halls}/login`);
  await page.getByLabel("Email").fill(accounts.halls.email);
  await page.getByLabel("Password").fill(accounts.halls.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: "Willow Hall" })).toBeVisible();
  await page.getByRole("link", { name: "Willow Hall" }).click();
  await expect(page.getByRole("heading", { name: "Willow Hall" })).toBeVisible();
  const image = page.locator("main img");
  await expect(image).toHaveAttribute("srcset", /halls-640w/);
  await context.clearCookies();
  await page.getByLabel("Purpose").fill("Expired session circle");
  await page.getByRole("button", { name: "Book this hall" }).click();
  await expect(page.getByText("Your session has expired.")).toBeVisible();
  await page.getByRole("link", { name: "Sign in again" }).click();
  await expect(page).toHaveURL(`${origins.halls}/login?next=%2Fapp%2Fhalls%2Fwillow`);
  await page.getByLabel("Email").fill(accounts.halls.email);
  await page.getByLabel("Password").fill(accounts.halls.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${origins.halls}/app/halls/willow`);
  await expect(page.getByRole("heading", { name: "Willow Hall" })).toBeVisible();
});

test("halls sitemap lists opted-in server and client pages", async ({ request }) => {
  const response = await request.get(`${origins.halls}/sitemap.xml`);
  expect(response.status()).toBe(200);
  const body = await response.text();
  expect(body).toContain("/status");
  expect(body).toContain("/app/halls/willow");
  expect(body).toContain("/ja/app/halls/willow");
  expect(body).not.toContain("/login");
  expect(body).not.toContain("/app/bookings");
});

test("halls assets carry cache headers", async ({ request }) => {
  const shell = await request.get(`${origins.halls}/app/halls`);
  const html = await shell.text();
  const loader = /src="([^"]*client\.js)"/.exec(html)?.[1] as string;
  const asset = await request.get(`${origins.halls}${loader}`);
  expect(asset.headers()["cache-control"]).toBe("public, max-age=3600");
});

test("halls spa leaves to static and server pages with a document transition", async ({ page }) => {
  await page.goto(`${origins.halls}/app/halls`);
  await expect(page.getByRole("link", { name: "Willow Hall" })).toBeVisible();
  await page.evaluate(() => {
    (globalThis as { spaMarker?: string }).spaMarker = "before-leave";
  });
  await page.getByRole("link", { name: "Guide" }).click();
  await expect(page.getByRole("heading", { name: "Guide" })).toBeVisible();
  const marker = await page.evaluate(
    () => (globalThis as { spaMarker?: string }).spaMarker,
  );
  expect(marker).toBeUndefined();
  await page.getByRole("link", { name: "Status" }).click();
  await expect(page.getByText("Confirmed bookings")).toBeVisible();
});

test("halls spa shows the dictionary fallback error and retries after a failed load", async ({ page }) => {
  let failApi = true;
  await page.route("**/api/halls", async (route) => {
    if (failApi) {
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.goto(`${origins.halls}/app/halls`);
  await expect(page.getByText("This page could not be loaded.")).toBeVisible();
  failApi = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("link", { name: "Willow Hall" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Halls" })).toBeFocused();
});

test("halls spa renders in Japanese under the locale prefix", async ({ page }) => {
  await page.goto(`${origins.halls}/ja/app/halls`);
  await expect(page.getByRole("heading", { name: "ホール一覧" })).toBeVisible();
  await page.getByRole("link", { name: "Willow Hall" }).click();
  await expect(page).toHaveURL(`${origins.halls}/ja/app/halls/willow`);
  await expect(page.getByRole("button", { name: "このホールを予約する" })).toBeVisible();
  await page.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(`${origins.halls}/app/halls/willow`);
  await expect(page.getByRole("button", { name: "Book this hall" })).toBeVisible();
});

import { expect, test } from "@playwright/test";
import { accounts, origins, signIn } from "./support.ts";

test("admin refuses a cross-origin form post to cache invalidation", async ({ page }) => {
  await signIn(page, origins.admin, accounts.admin);
  await page.goto(`${origins.attacker}/`);
  const responsePromise = page.waitForResponse((response) =>
    response.url().includes("/api/admin/cache/invalidate"),
  );
  await page.getByRole("button", { name: "Submit cross-origin form" }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(403);
  await expect(page.locator("body")).toContainText(
    "This action requires JavaScript: the endpoint does not accept a native form submission.",
  );
});

test("admin invalidates a cache tag from the dashboard UI", async ({ page }) => {
  await signIn(page, origins.admin, accounts.admin);
  await page.goto(`${origins.admin}/admin`);
  await expect(page.getByRole("heading", { name: "Admin dashboard" })).toBeVisible();
  await page.getByRole("button", { name: "Invalidate console-status cache" }).click();
  await expect(page.getByRole("status")).toContainText(
    'Cache tag "console-status" invalidated.',
  );
});

test("admin sends anonymous visitors from the dashboard to sign-in", async ({ page }) => {
  await page.goto(`${origins.admin}/admin`);
  await expect(page).toHaveURL(`${origins.admin}/login?next=%2Fadmin`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("admin session cookies carry the __Host- prefix and SameSite=Strict", async ({
  context,
  page,
}) => {
  await signIn(page, origins.admin, accounts.admin);
  const cookies = await context.cookies(origins.admin);
  const session = cookies.find((cookie) => cookie.name === "__Host-admin_console_session");
  expect(session).toBeDefined();
  expect(session?.secure).toBe(true);
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe("Strict");
  expect(session?.path).toBe("/");
  const csrf = cookies.find((cookie) => cookie.name === "__Host-kamski_csrf");
  expect(csrf).toBeDefined();
  expect(csrf?.secure).toBe(true);
  expect(csrf?.httpOnly).toBe(false);
  expect(csrf?.sameSite).toBe("Strict");
});

test("admin registers a passkey and signs in with it", async ({ context, page }) => {
  const origin = "http://localhost:8916",
    cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      automaticPresenceSimulation: true,
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      protocol: "ctap2",
      transport: "internal",
    },
  });
  await signIn(page, origin, accounts.admin);
  await page.goto(`${origin}/account`);
  await expect(page.getByRole("heading", { name: "Account" })).toBeVisible();
  await page.getByRole("button", { name: "Register a passkey" }).click();
  await expect(page.getByRole("status")).toContainText("Passkey registered.");
  await page.goto(`${origin}/login`);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("status")).toContainText("Signed out.");
  await page.getByRole("button", { name: "Continue with a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Account" })).toBeVisible();
  await expect(page.locator("body")).toContainText("Signed in as Alex Morgan (admin, u-admin).");
});

import { expect, test } from "@playwright/test";
import { origins } from "./support.ts";

test("live board feed receives SSE updates and rewrites the DOM", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  const connected = page.waitForResponse(
    (response) =>
      response.url().includes("/api/board/events") && response.status() === 200,
    { timeout: 10_000 },
  );
  await page.goto(`${origins.live}/`, { waitUntil: "domcontentloaded" });
  await connected;
  expect(pageErrors).toEqual([]);
  const feed = page.locator("section", {
    has: page.getByRole("heading", { name: "Board updates, as they happen" }),
  });
  await expect(feed.getByText(/open tasks across the site/)).toBeVisible({ timeout: 15_000 });
  await expect(feed.locator("li").first()).toBeVisible({ timeout: 15_000 });
});

test("live streaming fallback is replaced by the resolved section", async ({ page }) => {
  await page.goto(`${origins.live}/`, { waitUntil: "commit" });
  await expect(page.getByText("Loading the crew roster…")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Crew on site" })).toBeVisible();
  await expect(page.getByText("Loading the crew roster…")).toHaveCount(0);
});

test("live visible and media triggers hydrate only when their condition holds", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    requested.push(request.url());
  });
  await page.setViewportSize({ width: 1000, height: 400 });
  await page.goto(`${origins.live}/`, { waitUntil: "domcontentloaded" });
  const notice = page.locator('kamski-island[data-kamski-island="NoticePanel"]');
  const compact = page.locator('kamski-island[data-kamski-island="CompactPanel"]');
  await expect(notice).toHaveCount(1);
  await expect(compact).toHaveCount(1);
  const noticeSrc = await notice.getAttribute("data-kamski-src");
  const compactSrc = await compact.getAttribute("data-kamski-src");
  expect(noticeSrc).not.toBeNull();
  expect(compactSrc).not.toBeNull();
  await expect(page.getByRole("heading", { name: "Crew on site" })).toBeVisible();
  expect(requested.some((url) => url.endsWith(noticeSrc as string))).toBe(false);
  expect(requested.some((url) => url.endsWith(compactSrc as string))).toBe(false);
  await notice.scrollIntoViewIfNeeded();
  await expect
    .poll(() => requested.some((url) => url.endsWith(noticeSrc as string)))
    .toBe(true);
  await page.setViewportSize({ width: 600, height: 400 });
  await expect
    .poll(() => requested.some((url) => url.endsWith(compactSrc as string)))
    .toBe(true);
});

test("live page runs its nonce scripts without CSP violations", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (text.includes("Content Security Policy") || text.includes("Refused to")) {
      violations.push(text);
    }
  });
  page.on("pageerror", (error) => {
    violations.push(error.message);
  });
  const connected = page.waitForResponse(
    (response) =>
      response.url().includes("/api/board/events") && response.status() === 200,
    { timeout: 10_000 },
  );
  const response = await page.goto(`${origins.live}/`, { waitUntil: "domcontentloaded" });
  await connected;
  await expect(page.getByRole("heading", { name: "Crew on site" })).toBeVisible();
  await expect(page.getByText(/open tasks across the site/)).toBeVisible({ timeout: 15_000 });
  expect(violations).toEqual([]);
  const policy = response?.headers()["content-security-policy"] ?? "";
  const nonce = /'nonce-([^']+)'/u.exec(policy)?.[1];
  expect(nonce).toBeTruthy();
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("object-src 'none'");
  const scriptNonces = await page.evaluate(() =>
    [...document.querySelectorAll("script")].map((script) => script.nonce),
  );
  expect(scriptNonces.length).toBeGreaterThan(0);
  expect(scriptNonces.every((value) => value === nonce)).toBe(true);
  const inlineRan = await page.evaluate(() => {
    const marker = "__kamskiInlineProbe";
    Reflect.deleteProperty(globalThis, marker);
    const script = document.createElement("script");
    script.textContent = `globalThis.${marker} = true;`;
    document.body.append(script);
    return Reflect.get(globalThis, marker) === true;
  });
  expect(inlineRan).toBe(false);
});

test("live channels page streams a channel and shows the shift summary", async ({ page }) => {
  await page.goto(`${origins.live}/channels`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Site channels" })).toBeVisible();
  await expect(page.getByText(/North gate opens/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Weather" }).click();
  await expect(page.getByText(/Clear skies over the yard/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/9007199254740993/)).toBeVisible();
});

test("live echo socket exchanges typed messages", async ({ page }) => {
  await page.goto(`${origins.live}/`, { waitUntil: "domcontentloaded" });
  const section = page.locator("section", {
    has: page.getByRole("heading", { name: "Echo socket" }),
  });
  await expect(section.getByText("connected")).toBeVisible({ timeout: 15_000 });
  await section.getByLabel("Message").fill("hello socket");
  await section.getByRole("button", { name: "Send" }).click();
  await expect(section.getByText("echo: hello socket")).toBeVisible();
});

test("live display name form works without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${origins.live}/`);
  await page.getByLabel("Display name").fill("No Script Spotter");
  await page.getByRole("button", { name: "Save display name" }).click();
  await expect(page).toHaveURL(`${origins.live}/`);
  await expect(page.getByText("Welcome back, No Script Spotter.")).toBeVisible();
  await context.close();
});

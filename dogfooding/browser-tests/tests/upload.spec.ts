import { expect, test } from "@playwright/test";
import { accounts, origins, signIn } from "./support.ts";

function fixture(name: string): string {
  return new URL(`../fixtures/${name}`, import.meta.url).pathname;
}

test("upload submits a real file and reports type violations per field", async ({ page }) => {
  await signIn(page, origins.upload, accounts.upload);
  await page.goto(`${origins.upload}/submit`);
  await expect(page.getByLabel("Title", { exact: true })).toBeVisible();
  await page.getByLabel("Title", { exact: true }).fill("Harbour at dawn");
  await page.getByLabel("Photographer", { exact: true }).first().fill("June Park");
  await page.getByLabel("Contact (email)", { exact: true }).first().fill("june@example.com");
  const photo = page.getByLabel(/^Photo \(PNG or JPEG/);
  await photo.setInputFiles(fixture("notes.txt"));
  await page.getByRole("button", { name: "Submit photo" }).click();
  await expect(page.locator('[data-kamski-error-for="photo"]')).not.toHaveText("");
  await photo.setInputFiles(fixture("harbour.png"));
  await page.getByRole("button", { name: "Submit photo" }).click();
  await expect(page.getByRole("status")).toContainText("Received as");
  await expect(page.getByRole("status")).toContainText("harbour.png");
});

test("upload submits a batch of photos and lists the receipts", async ({ page }) => {
  await signIn(page, origins.upload, accounts.upload);
  await page.goto(`${origins.upload}/submit`);
  await expect(page.getByRole("heading", { name: "Submit a batch" })).toBeVisible();
  await page.getByLabel("Batch title").fill("Harbour series");
  const batch = page.locator("section", {
    has: page.getByRole("heading", { name: "Submit a batch" }),
  });
  await batch.getByLabel("Photographer").fill("June Park");
  await batch.getByLabel("Contact (email)").fill("june@example.com");
  await batch.getByLabel(/Photos \(PNG or JPEG\)/).setInputFiles([
    fixture("harbour.png"),
    fixture("harbour.png"),
  ]);
  await batch.getByRole("button", { name: "Submit batch" }).click();
  await expect(batch.getByRole("status")).toContainText("Received 2 photos as batch-");
});

test("upload validation moves focus to the first invalid field and announces a summary", async ({
  page,
}) => {
  await signIn(page, origins.upload, accounts.upload);
  await page.goto(`${origins.upload}/submit`);
  await page.getByRole("button", { name: "Submit photo" }).click();
  const summary = page.locator("[data-kamski-error-summary]");
  await expect(summary).toHaveAttribute("role", "alert");
  await expect(summary).not.toHaveText("");
  await expect
    .poll(() =>
      page.evaluate(() => document.activeElement?.getAttribute("aria-invalid")),
    )
    .toBe("true");
});

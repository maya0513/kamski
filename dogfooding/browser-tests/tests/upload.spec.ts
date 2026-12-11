import { expect, test } from "@playwright/test";
import { accounts, origins, signIn } from "./support.ts";

function fixture(name: string): string {
  return new URL(`../fixtures/${name}`, import.meta.url).pathname;
}

test("upload submits a real file and reports type violations per field", async ({ page }) => {
  await signIn(page, origins.upload, accounts.upload);
  await page.goto(`${origins.upload}/submit`);
  await expect(page.getByLabel("Title")).toBeVisible();
  await page.getByLabel("Title").fill("Harbour at dawn");
  await page.getByLabel("Photographer").fill("June Park");
  await page.getByLabel("Contact (email)").fill("june@example.com");
  const photo = page.getByLabel(/Photo \(PNG or JPEG/);
  await photo.setInputFiles(fixture("notes.txt"));
  await page.getByRole("button", { name: "Submit photo" }).click();
  await expect(page.locator('[data-kamski-error-for="photo"]')).not.toHaveText("");
  await photo.setInputFiles(fixture("harbour.png"));
  await page.getByRole("button", { name: "Submit photo" }).click();
  await expect(page.getByRole("status")).toContainText("Received as");
  await expect(page.getByRole("status")).toContainText("harbour.png");
});

import { expect, test, type Page } from "@playwright/test";
import { origins } from "./support.ts";

const axePath = new URL("../node_modules/axe-core/axe.min.js", import.meta.url).pathname;

interface AxeViolation {
  id: string;
  impact: string | null;
  nodes: { target: string[] }[];
}

async function audit(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async (): Promise<AxeViolation[]> => {
    const axe = (
      globalThis as unknown as {
        axe: { run(): Promise<{ violations: AxeViolation[] }> };
      }
    ).axe;
    const results = await axe.run();
    return results.violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    );
  });
  expect(
    violations.map(
      (violation) =>
        `${violation.id} (${violation.impact}) at ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
}

test.use({ bypassCSP: true });

test("key pages pass automated accessibility checks", async ({ page }) => {
  await audit(page, `${origins.articles}/`);
  await audit(page, `${origins.articles}/articles/counting-rings-in-a-fallen-oak/`);
  await audit(page, `${origins.catalog}/`);
  await audit(page, `${origins.shop}/`);
  await audit(page, `${origins.live}/`);
  await audit(page, `${origins.upload}/login`);
  await audit(page, `${origins.admin}/login`);
  await audit(page, `${origins.library}/`);
  await audit(page, `${origins.halls}/`);
});

import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { origins } from "./support.ts";

const axePath = new URL("../node_modules/axe-core/axe.min.js", import.meta.url).pathname;

const AXE_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag2aaa",
  "wcag21a",
  "wcag21aa",
  "wcag21aaa",
  "wcag22aa",
  "best-practice",
];

interface AxeNode {
  target: string[];
  html: string;
  failureSummary?: string;
}

interface AxeRuleResult {
  id: string;
  impact: string | null;
  help: string;
  helpUrl: string;
  tags: string[];
  nodes: AxeNode[];
}

interface AxeReport {
  url: string;
  tags: string[];
  violations: AxeRuleResult[];
  incomplete: AxeRuleResult[];
  passes: AxeRuleResult[];
  inapplicable: AxeRuleResult[];
}

async function audit(page: Page, testInfo: TestInfo, url: string): Promise<void> {
  await page.goto(url);
  await page.addScriptTag({ path: axePath });
  const report = await page.evaluate(
    async (tags: string[]): Promise<Omit<AxeReport, "url" | "tags">> => {
      const axe = (
        globalThis as unknown as {
          axe: {
            run(
              context: Document,
              options: { runOnly: { type: "tag"; values: string[] } },
            ): Promise<Omit<AxeReport, "url" | "tags">>;
          };
        }
      ).axe;
      const results = await axe.run(document, { runOnly: { type: "tag", values: tags } });
      return {
        incomplete: results.incomplete,
        inapplicable: results.inapplicable,
        passes: results.passes,
        violations: results.violations,
      };
    },
    AXE_TAGS,
  );
  const full: AxeReport = { url, tags: AXE_TAGS, ...report };
  await testInfo.attach("axe-report.json", {
    body: `${JSON.stringify(full, null, 2)}\n`,
    contentType: "application/json",
  });
  const summarize = (kind: string, results: AxeRuleResult[]): string[] =>
    results.map(
      (result) =>
        `${kind} ${result.id} (${result.impact ?? "no impact"}) at ${result.nodes
          .map((node) => node.target.join(" "))
          .join(", ")}`,
    );
  expect([
    ...summarize("violation", report.violations),
    ...summarize("incomplete", report.incomplete),
  ]).toEqual([]);
}

test.use({ bypassCSP: true });

const PAGES: readonly (readonly [string, string])[] = [
  ["articles home", `${origins.articles}/`],
  [
    "articles article",
    `${origins.articles}/articles/counting-rings-in-a-fallen-oak/`,
  ],
  ["catalog home", `${origins.catalog}/`],
  ["shop home", `${origins.shop}/`],
  ["live home", `${origins.live}/`],
  ["upload login", `${origins.upload}/login`],
  ["admin login", `${origins.admin}/login`],
  ["library home", `${origins.library}/`],
  ["halls home", `${origins.halls}/`],
];

for (const [name, url] of PAGES) {
  test(`${name} passes automated accessibility checks`, async ({ page }, testInfo) => {
    await audit(page, testInfo, url);
  });
}

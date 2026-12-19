import { defineConfig } from "@playwright/test";
import appList from "../apps.json" with { type: "json" };

const APP_NAMES = ["articles", "catalog", "shop", "live", "upload", "admin", "library", "halls"] as const;

type AppName = (typeof APP_NAMES)[number];

const apps = appList.apps.map((app) => app.name);

if (apps.join(",") !== APP_NAMES.join(",")) {
  throw new Error("dogfooding/apps.json app names differ from playwright.config.ts APP_NAMES");
}

export const ports = {
  ...Object.fromEntries(appList.apps.map((app) => [app.name, app.browserPort])),
  attacker: 8921,
} as Record<AppName | "attacker", number>;

export const origins = Object.fromEntries(
  Object.entries(ports).map(([name, port]) => [name, `http://127.0.0.1:${port}`]),
) as Record<AppName | "attacker", string>;

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 3,
  retries: 0,
  reporter: "list",
  outputDir: "artifacts/test-results",
  projects: [
    ...APP_NAMES.map((name) => ({ name, testMatch: `${name}.spec.ts` })),
    { name: "accessibility", testMatch: "accessibility.spec.ts" },
  ],
  use: {
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH === undefined
      ? {}
      : { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } }),
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: [
    ...APP_NAMES.map((name) => ({
      command: `./node_modules/.bin/kamski start --port ${ports[name]}`,
      cwd: `../${name}`,
      ...(name === "admin" ? { env: { ORIGIN: `http://localhost:${ports[name]}` } } : {}),
      url: `${origins[name]}/`,
      reuseExistingServer: false,
      timeout: 30_000,
    })),
    {
      command: "node attacker-server.ts",
      env: {
        ATTACKER_PORT: String(ports.attacker),
        ATTACKER_TARGET_URL: `${origins.admin}/api/admin/cache/invalidate`,
      },
      url: `${origins.attacker}/`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});

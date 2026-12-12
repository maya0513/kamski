import { defineConfig } from "@playwright/test";

export const ports = {
  articles: 8911,
  catalog: 8912,
  shop: 8913,
  live: 8914,
  upload: 8915,
  admin: 8916,
  library: 8917,
  attacker: 8921,
} as const;

export const origins = {
  articles: `http://127.0.0.1:${ports.articles}`,
  catalog: `http://127.0.0.1:${ports.catalog}`,
  shop: `http://127.0.0.1:${ports.shop}`,
  live: `http://127.0.0.1:${ports.live}`,
  upload: `http://127.0.0.1:${ports.upload}`,
  admin: `http://127.0.0.1:${ports.admin}`,
  library: `http://127.0.0.1:${ports.library}`,
  attacker: `http://127.0.0.1:${ports.attacker}`,
} as const;

const apps = ["articles", "catalog", "shop", "live", "upload", "admin", "library"] as const;

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 3,
  retries: 0,
  reporter: "list",
  outputDir: "artifacts/test-results",
  projects: apps.map((name) => ({ name, testMatch: `${name}.spec.ts` })),
  use: {
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: [
    ...apps.map((name) => ({
      command: `./node_modules/.bin/kamski start --port ${ports[name]}`,
      cwd: `../${name}`,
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

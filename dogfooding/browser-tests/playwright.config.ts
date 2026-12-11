import { defineConfig } from "@playwright/test";

const apps = [
  { name: "articles", port: 8911 },
  { name: "catalog", port: 8912 },
  { name: "shop", port: 8913 },
  { name: "live", port: 8914 },
  { name: "upload", port: 8915 },
  { name: "admin", port: 8916 },
];

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  outputDir: "artifacts/test-results",
  use: {
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: [
    ...apps.map((app) => ({
      command: `./node_modules/.bin/kamski start --port ${app.port}`,
      cwd: `../${app.name}`,
      url: `http://127.0.0.1:${app.port}/`,
      reuseExistingServer: false,
      timeout: 30_000,
    })),
    {
      command: "node attacker-server.mjs",
      url: "http://127.0.0.1:8921/",
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});

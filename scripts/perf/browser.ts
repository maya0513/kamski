import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { chromium, type Browser } from "@playwright/test";
import {
  assertBuilt,
  measurementHeader,
  sampleSummary,
  rootDir,
  round,
  sleep,
  startApp,
  waitForApp,
  waitForOk,
} from "./shared.ts";

const HALLS_PORT = 8931;
const DEV_PORT = 8932;
const MODULE_PORT = 8933;

function transpiledModule(relativePath: string): string {
  const source = readFileSync(join(rootDir, relativePath), "utf8");
  return stripTypeScriptTypes(source)
    .replaceAll("./route-table.ts", "./route-table.js")
    .replaceAll("../routing/router.ts", "./router.js")
    .replaceAll("./route-pattern.ts", "./route-pattern.js")
    .replaceAll("@kamski-js/i18n", "./i18n.js");
}

function i18nModule(): string {
  const helpers = ["record.ts", "relative-path.ts", "error.ts"].map((file) =>
    stripTypeScriptTypes(readFileSync(join(rootDir, "packages/core/src", file), "utf8")),
  );
  const source = readFileSync(join(rootDir, "packages/i18n/src/config.ts"), "utf8");
  const config = stripTypeScriptTypes(source).replace(
    /^import[^;]+from "@kamski-js\/core\/internal";$/mu,
    "",
  );
  return [...helpers, config].join("\n");
}

async function startModuleServer(): Promise<{ origin: string; stop(): Promise<void> }> {
  const modules = new Map([
    ["/navigation-dom.js", transpiledModule("packages/frontend/src/client/navigation-dom.ts")],
    ["/route-table.js", transpiledModule("packages/frontend/src/client/route-table.ts")],
    ["/router.js", transpiledModule("packages/frontend/src/routing/router.ts")],
    ["/route-pattern.js", transpiledModule("packages/frontend/src/routing/route-pattern.ts")],
    ["/i18n.js", i18nModule()],
  ]);
  const server = createServer((request, response) => {
    const body = modules.get(request.url ?? "");
    if (body === undefined) {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<!doctype html><html><head><title>perf</title></head><body></body></html>");
      return;
    }
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(MODULE_PORT, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${MODULE_PORT}`,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function measureHalls(browser: Browser): Promise<void> {
  assertBuilt("halls");
  const app = startApp("halls", "start", HALLS_PORT);
  try {
    await waitForApp(app, `${app.origin}/app/halls`, 30_000);
    const initial: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const started = performance.now();
      await page.goto(`${app.origin}/app/halls`);
      await page.getByRole("link", { name: "Willow Hall" }).waitFor();
      initial.push(performance.now() - started);
      await context.close();
    }
    console.log(
      `halls initial load /app/halls, fresh context, goto to hall list visible: ` +
        `${sampleSummary(initial)}`,
    );
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${app.origin}/app/halls`);
    await page.getByRole("link", { name: "Willow Hall" }).waitFor();
    const forward: number[] = [];
    const back: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      let started = performance.now();
      await page.getByRole("link", { name: "Willow Hall" }).click();
      await page.getByRole("heading", { name: "Willow Hall" }).waitFor();
      forward.push(performance.now() - started);
      started = performance.now();
      await page.goBack();
      await page.getByRole("link", { name: "Maple Hall" }).waitFor();
      back.push(performance.now() - started);
    }
    console.log(
      `halls SPA transition list to detail, click to heading visible: ` +
        `${sampleSummary(forward)}`,
    );
    console.log(
      `halls SPA transition back to loaded list, goBack to list visible: ` +
        `${sampleSummary(back)}`,
    );
    await context.close();
  } finally {
    await app.stop();
  }
}

const domBench = async (): Promise<Record<string, number>> => {
  const mod = (await import("/navigation-dom.js")) as {
    sanitizeDocument(doc: Document): void;
    syncAlternateLinks(previous: string, target: string, i18n: unknown): void;
  };
  const medianOf = (values: number[]): number => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] as number;
  };
  const results: Record<string, number> = {};
  for (const rows of [50, 500]) {
    const rowHtml = Array.from(
      { length: rows },
      (_, i) =>
        `<tr><td>Hall ${i}</td><td><a href="/app/halls/hall-${i}" onclick="return false">open</a></td>` +
        `<td>${i % 10 === 0 ? `<script src="/x-${i}.js"></script>` : ""}capacity ${i}</td></tr>`,
    ).join("");
    const html = `<!doctype html><html><head><title>t</title></head><body><table>${rowHtml}</table></body></html>`;
    const iterations = rows === 50 ? 50 : 20;
    const parseTimes: number[] = [];
    const sanitizeTimes: number[] = [];
    for (let roundIndex = 0; roundIndex < 5; roundIndex += 1) {
      let started = performance.now();
      for (let i = 0; i < iterations; i += 1) {
        new DOMParser().parseFromString(html, "text/html");
      }
      parseTimes.push((performance.now() - started) / iterations);
      const docs = Array.from({ length: iterations }, () =>
        new DOMParser().parseFromString(html, "text/html"),
      );
      started = performance.now();
      for (const doc of docs) {
        mod.sanitizeDocument(doc);
      }
      sanitizeTimes.push((performance.now() - started) / iterations);
    }
    results[`parse${rows}`] = medianOf(parseTimes);
    results[`sanitize${rows}`] = medianOf(sanitizeTimes);
  }
  const i18n = { defaultLocale: "en", locales: ["en", "ja"], prefixDefaultLocale: false };
  for (const count of [1000, 100, 0]) {
    document.head.innerHTML =
      `<link rel="alternate" hreflang="en" href="/app/halls">` +
      `<link rel="alternate" hreflang="ja" href="/ja/app/halls">`;
    document.body.innerHTML =
      `<a href="/app/halls" hreflang="ja">ja</a>`.repeat(count) +
      `<a href="/app/halls" hreflang="fr">fr</a>`.repeat(count);
    let started = performance.now();
    mod.syncAlternateLinks("/app/halls", "/app/halls/willow", i18n);
    results[`alternateFirst${count}`] = performance.now() - started;
    const cachedTimes: number[] = [];
    let previous = "/app/halls/willow";
    for (let roundIndex = 0; roundIndex < 5; roundIndex += 1) {
      started = performance.now();
      for (let i = 0; i < 50; i += 1) {
        const target = previous.endsWith("willow") ? "/app/halls/cedar" : "/app/halls/willow";
        mod.syncAlternateLinks(previous, target, i18n);
        previous = target;
      }
      cachedTimes.push((performance.now() - started) / 50);
    }
    results[`alternateCached${count}`] = medianOf(cachedTimes);
  }
  const replaceTimes: number[] = [];
  for (let roundIndex = 0; roundIndex < 5; roundIndex += 1) {
    const started = performance.now();
    for (let i = 0; i < 2000; i += 1) {
      history.replaceState({ kamskiScroll: i }, "", location.href);
    }
    replaceTimes.push(((performance.now() - started) * 1000) / 2000);
  }
  results.replaceStateUs = medianOf(replaceTimes);
  return results;
};

async function measureDom(browser: Browser): Promise<void> {
  const server = await startModuleServer();
  try {
    const page = await browser.newPage();
    await page.goto(`${server.origin}/`);
    const results = await page.evaluate(domBench);
    for (const rows of [50, 500]) {
      console.log(
        `DOMParser parse of a ${rows}-row document: median ${(results[`parse${rows}`] as number).toFixed(3)} ms`,
      );
      console.log(
        `sanitizeDocument on a ${rows}-row document: median ${(results[`sanitize${rows}`] as number).toFixed(3)} ms`,
      );
    }
    for (const count of [1000, 100, 0]) {
      console.log(
        `syncAlternateLinks with ${count} switcher and ${count} other hreflang anchors: ` +
          `first scan ${(results[`alternateFirst${count}`] as number).toFixed(3)} ms, ` +
          `cached rewrite median ${(results[`alternateCached${count}`] as number).toFixed(3)} ms`,
      );
    }
    console.log(
      `history.replaceState: median ${round(results.replaceStateUs as number, 1)} us per call`,
    );
    await page.close();
  } finally {
    await server.stop();
  }
}

async function measureHmr(browser: Browser): Promise<void> {
  const loginPath = join(rootDir, "dogfooding", "halls", "routes", "login.tsx");
  const original = readFileSync(loginPath, "utf8");
  const needle = `<h1>{t(locale, "login")}</h1>`;
  if (!original.includes(needle)) {
    throw new Error("halls login heading shape changed; update the HMR measurement");
  }
  const app = startApp("halls", "dev", DEV_PORT);
  try {
    await waitForOk(`${app.origin}/login`, 60_000);
    const page = await browser.newPage();
    await page.goto(`${app.origin}/login`);
    await page.locator('input[type="email"]').fill("perf@example.com");
    await sleep(1000);
    const samples: number[] = [];
    for (const suffix of ["perf", "perf2", "perf3"]) {
      const started = performance.now();
      writeFileSync(loginPath, original.replace(needle, `<h1>{t(locale, "login")} ${suffix}</h1>`));
      await page.waitForFunction(
        (text) => document.querySelector("h1")?.textContent?.includes(text) === true,
        suffix,
        { timeout: 30_000 },
      );
      samples.push(performance.now() - started);
      await sleep(500);
    }
    const email = await page.locator('input[type="email"]').inputValue();
    console.log(
      `halls dev HMR login heading edit to updated DOM: ${sampleSummary(samples)}, ` +
        `typed email intact: ${email === "perf@example.com"}`,
    );
    await page.close();
  } finally {
    writeFileSync(loginPath, original);
    await app.stop();
  }
  if (readFileSync(loginPath, "utf8") !== original) {
    throw new Error("halls login page was not restored after the HMR measurement");
  }
}

console.log(measurementHeader("headless Chromium through Playwright"));
console.log(
  "prerequisite: packages built and the halls app built (kamski build in dogfooding/halls)",
);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const browser = await chromium.launch(executablePath === undefined ? {} : { executablePath });
try {
  console.log(`chromium: ${browser.version()}`);
  await measureHalls(browser);
  await measureDom(browser);
  if (process.argv.includes("--hmr")) {
    await measureHmr(browser);
  }
} finally {
  await browser.close();
}

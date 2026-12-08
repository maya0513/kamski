import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

function packageJsonSource(name: string): string {
  return `${JSON.stringify(
    {
      name,
      version: "0.1.0",
      private: true,
      type: "module",
      scripts: {
        build: "kamski build",
        dev: "kamski dev",
        start: "kamski start",
      },
      dependencies: {
        "@kamski-js/backend": "^0.10.1",
        "@kamski-js/frontend": "^0.10.1",
        "@preact/signals": "^2.11.4",
        preact: "^11.2.0",
      },
    },
    null,
    2,
  )}\n`;
}

function configSource(name: string): string {
  return [
    'import { defineConfig } from "@kamski-js/frontend";',
    "",
    `export default defineConfig({ title: ${JSON.stringify(name)} });`,
    "",
  ].join("\n");
}

const INDEX_PAGE_SOURCE = [
  "export default function Home() {",
  "  return (",
  "    <main>",
  "      <h1>Welcome to kamski</h1>",
  "      <p>Edit routes/index.tsx to start building.</p>",
  '      <p>Open <a href="/now">/now</a> for a page rendered on the server.</p>',
  "    </main>",
  "  );",
  "}",
  "",
].join("\n");

const NOW_PAGE_SOURCE = [
  'export const mode = "ssr";',
  "",
  "export function load() {",
  "  return { now: new Date().toISOString() };",
  "}",
  "",
  "export default function Now(props: { data: { now: string } }) {",
  "  return (",
  "    <main>",
  "      <h1>Now</h1>",
  "      <p>Rendered on the server at {props.data.now}</p>",
  "    </main>",
  "  );",
  "}",
  "",
].join("\n");

const HEALTH_ENDPOINT_SOURCE = [
  'import { endpoint, v } from "@kamski-js/backend";',
  "",
  "export default endpoint(",
  "  {",
  '    auth: "public",',
  '    method: "GET",',
  '    output: v.object({ status: v.literal("ok") }),',
  '    path: "/api/health",',
  "  },",
  '  () => ({ status: "ok" as const }),',
  ");",
  "",
].join("\n");

const SERVER_FILE_SOURCE = [
  "/**",
  " * サーバ設定ファイル。createCtx が用意したオブジェクトが、",
  " * エンドポイントとページの load に同じものとして渡る。",
  " */",
  "export function createCtx(): Record<string, unknown> {",
  "  return {};",
  "}",
  "",
].join("\n");

export async function scaffoldProject(name: string, parentDir: string): Promise<string[]> {
  if (!NAME_PATTERN.test(name) || name === "." || name === "..") {
    throw new Error(
      `invalid project name: ${name} (use letters, digits, ".", "_" and "-", starting with a letter or digit)`,
    );
  }
  const target = join(parentDir, name);
  if (existsSync(target)) {
    const existing = await readdir(target);
    if (existing.length > 0) {
      throw new Error(`directory already exists and is not empty: ${target}`);
    }
  }
  const files: { path: string; source: string }[] = [
    { path: "package.json", source: packageJsonSource(name) },
    { path: "kamski.config.ts", source: configSource(name) },
    { path: join("routes", "index.tsx"), source: INDEX_PAGE_SOURCE },
    { path: join("routes", "now.tsx"), source: NOW_PAGE_SOURCE },
    { path: join("endpoints", "health.ts"), source: HEALTH_ENDPOINT_SOURCE },
    { path: "kamski.server.ts", source: SERVER_FILE_SOURCE },
  ];
  await Promise.all(
    files.map(async (file) => {
      const full = join(target, file.path);
      await mkdir(join(full, ".."), { recursive: true });
      await writeFile(full, file.source);
    }),
  );
  return files.map((file) => file.path);
}

/**
 * 雛形の生成（kamski new <name>）：最小プロジェクトを書き出す。
 *
 * テンプレートはパッケージ内に文字列として持つ（vp pack が dist
 * だけを配るため、テンプレートファイルは同梱できない）。生成物は
 * package.json、kamski.config.ts、ページ1つ、エンドポイント1つ、
 * kamski.server.ts の5点だけであり、依存の解決やインストールは
 * 行わない（利用者が pnpm install する）。
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** プロジェクト名の形。パスの区切りや相対指定を持ち込ませない。 */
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
        "@kamski-js/backend": "^0.9.0",
        "@kamski-js/frontend": "^0.9.0",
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

/** 生成したファイルの相対パス一覧を返す。 */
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

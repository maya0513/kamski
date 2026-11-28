// docs/design.md を正本として、このサイトの Markdown ページを生成する。
// design.md の ## 節ごとに1ページを作り、冒頭部からは目次ページを作る。
// 生成物（routes/*.md）はコミットしない（.gitignore 済み）。
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const siteDir = dirname(fileURLToPath(import.meta.url));
const source = await readFile(join(siteDir, "..", "docs", "design.md"), "utf8");

// 節の見出しから URL のスラッグへの対応はここだけに置く。
// design.md に新しい節が増えたら、ここに足さない限り生成を止める。
const slugs = new Map([
  ["ルーティングとルートモジュール", "routing"],
  ["island", "islands"],
  ["直列化", "serialization"],
  ["ビルドと出力", "build"],
  ["ランタイム（サーバ層）", "runtime"],
  ["設定", "config"],
  ["パッケージの形", "package"],
  ["ツールチェーン", "toolchain"],
  ["品質の仕組み", "quality"],
  ["現在の制限", "limitations"],
]);

const lines = source.split("\n");
const firstSection = lines.findIndex((line) => line.startsWith("## "));
if (firstSection < 0) {
  throw new Error("docs/design.md に ## 節が見つかりません");
}
const prelude = lines.slice(0, firstSection);
const sections = [];
let current = null;
for (const line of lines.slice(firstSection)) {
  if (line.startsWith("## ")) {
    current = { body: [line], heading: line.slice(3).trim() };
    sections.push(current);
  } else if (current !== null) {
    current.body.push(line);
  }
}

const routesDir = join(siteDir, "routes");
const generated = new Set(["index.md"]);
const toc = [];
for (const section of sections) {
  const slug = slugs.get(section.heading);
  if (slug === undefined) {
    throw new Error(
      `未知の節「${section.heading}」: site/prepare.mjs の slugs に対応を足してください`,
    );
  }
  const file = `${slug}.md`;
  generated.add(file);
  toc.push(`- [${section.heading}](/${slug})`);
  const body = [...section.body, "", "---", "", "[目次へ戻る](/)"];
  await writeFile(
    join(routesDir, file),
    `---\ntitle: "${section.heading}"\n---\n\n${body.join("\n")}`,
  );
}

// 冒頭部（# タイトル行を除く）を目次ページにする。
const intro = prelude.filter((line) => !line.startsWith("# "));
const index = [
  "---",
  'title: "kamski 設計メモ"',
  "---",
  "",
  ...intro,
  "## 目次",
  "",
  ...toc,
  "",
  "このサイトは `docs/design.md` から生成され、kamski 自身でビルドされています。",
];
await writeFile(join(routesDir, "index.md"), index.join("\n"));

// 節が消えた場合に生成ページが残らないよう、生成対象外の .md を消す。
for (const file of await readdir(routesDir)) {
  if (file.endsWith(".md") && !generated.has(file)) {
    await rm(join(routesDir, file));
  }
}
console.log(`generated ${generated.size} pages from docs/design.md`);

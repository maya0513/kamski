import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const siteDir = dirname(fileURLToPath(import.meta.url));
const source = await readFile(join(siteDir, "..", "docs", "design.md"), "utf8");

const slugs = new Map([
  ["Routing and route modules", "routing"],
  ["Islands", "islands"],
  ["Serialization", "serialization"],
  ["Build and output", "build"],
  ["Runtime (the server layer)", "runtime"],
  ["Backend", "backend"],
  ["Configuration", "config"],
  ["Package shape", "package"],
  ["Toolchain", "toolchain"],
  ["Quality", "quality"],
  ["Current limitations", "limitations"],
]);

const lines = source.split("\n");
const firstSection = lines.findIndex((line) => line.startsWith("## "));
if (firstSection < 0) {
  throw new Error("no ## section found in docs/design.md");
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
      `unknown section "${section.heading}": add a mapping to slugs in site/prepare.mjs`,
    );
  }
  const file = `${slug}.md`;
  generated.add(file);
  toc.push(`- [${section.heading}](/${slug})`);
  const body = [...section.body, "", "---", "", "[Back to contents](/)"];
  await writeFile(
    join(routesDir, file),
    `---\ntitle: "${section.heading}"\n---\n\n${body.join("\n")}`,
  );
}

const intro = prelude.filter((line) => !line.startsWith("# "));
const index = [
  "---",
  'title: "kamski design notes"',
  "---",
  "",
  ...intro,
  "## Contents",
  "",
  ...toc,
  "",
  "This site is generated from `docs/design.md` and built with kamski itself.",
];
await writeFile(join(routesDir, "index.md"), index.join("\n"));

for (const file of await readdir(routesDir)) {
  if (file.endsWith(".md") && !generated.has(file)) {
    await rm(join(routesDir, file));
  }
}
console.log(`generated ${generated.size} pages from docs/design.md`);

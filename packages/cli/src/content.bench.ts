import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { v } from "@kamski-js/validation";
import { bench, group, run } from "mitata";
import { collectContentData, contentModuleSource } from "./build/content-collections.ts";
import { parseYaml } from "./build/yaml.ts";
import { createContentAccess } from "@kamski-js/content/internal";
import { parseFrontmatter, renderMarkdown } from "@kamski-js/frontend/internal/markdown";
import { defineCollection, defineCollections, reference } from "@kamski-js/content";

const authorSchema = v.object({ beat: v.string(), name: v.string() });
const authorRef = reference("authors");
const tagList = v.array(v.string());
const postSchema = v.object({
  author: authorRef,
  date: v.string(),
  tags: tagList,
  title: v.string(),
});
const authors = defineCollection({
  runtime: "server",
  dir: "content/authors",
  schema: authorSchema,
  type: "data",
});
const posts = defineCollection({
  runtime: "server",
  dir: "content/posts",
  schema: postSchema,
  type: "content",
  trust: "author",
});
const collections = defineCollections({ authors, posts });

const body =
  "# Title\n\nA paragraph of bench prose with *emphasis* and a [link](/about).\n\n".repeat(12);
const html = renderMarkdown(body);
const generated = {
  authors: Array.from({ length: 50 }, (_, i) => ({
    collection: "authors",
    data: { beat: `beat ${i}`, name: `Author ${i}` },
    id: `author-${i}`,
  })),
  posts: Array.from({ length: 1000 }, (_, i) => ({
    body,
    collection: "posts",
    data: {
      author: { collection: "authors", id: `author-${i % 50}` },
      date: "2026-12-12",
      tags: ["bench", "content"],
      title: `Post ${i}`,
    },
    html,
    id: `post-${String(i).padStart(4, "0")}`,
  })),
};
const access = createContentAccess<typeof collections>(generated);
const localizedAccess = createContentAccess<typeof collections>(
  {
    posts: Array.from({ length: 1000 }, (_, i) => ({
      collection: "posts",
      data: {
        author: { collection: "authors", id: `author-${i % 50}` },
        date: "2026-12-12",
        tags: ["bench"],
        title: `Post ${i}`,
      },
      id: `post-${String(Math.floor(i / 2)).padStart(4, "0")}`,
      locale: i % 2 === 0 ? "en" : "ja",
    })),
  },
  { defaultLocale: "en", locales: ["en", "ja"] },
);
localizedAccess.getCollection("posts", "ja");
const shortBodies = Array.from(
  { length: 200 },
  (_, i) => `# Post ${i}\n\nA short paragraph of bench prose for post ${i}.\n`,
);
for (const shortBody of shortBodies) {
  renderMarkdown(shortBody);
}
const collected = {
  authors: generated.authors,
  posts: generated.posts,
};

const frontmatterSource = `---\ntitle: "Bench post"\ndate: "2026-12-12"\nauthor: author-1\ntags:\n  - bench\n  - content\n---\n${body}`;
const largeFrontmatterSource = `---\ntitle: "Bench post"\ndate: "2026-12-12"\nauthor: author-1\n---\n${body.repeat(40)}`;
const yamlSource = "name: Aoi\nbeat: rivers and hills\nrank: 3\nactive: true\n";
const yamlSequence = Array.from(
  { length: 200 },
  (_, i) => `- name: item-${i}\n  rank: ${i}\n  active: true\n`,
).join("");

const root = mkdtempSync(join(tmpdir(), "kamski-content-bench-"));
mkdirSync(join(root, "content", "posts"), { recursive: true });
mkdirSync(join(root, "content", "authors"), { recursive: true });
for (let i = 0; i < 200; i += 1) {
  writeFileSync(
    join(root, "content", "posts", `post-${String(i).padStart(4, "0")}.md`),
    `---\ntitle: "Post ${i}"\ndate: "2026-12-12"\nauthor: author-${i % 20}\ntags:\n  - bench\n  - content\n---\n${body}`,
  );
}
for (let i = 0; i < 20; i += 1) {
  writeFileSync(
    join(root, "content", "authors", `author-${i}.yaml`),
    `name: Author ${i}\nbeat: beat ${i}\n`,
  );
}

group("content collections", () => {
  bench("createContentAccess (1000 posts, 50 authors)", () =>
    createContentAccess<typeof collections>(generated));
  bench("getCollection posts (1000 entries)", () => access.getCollection("posts"));
  bench("getEntry hit", () => access.getEntry("posts", "post-0500"));
  bench("getEntry miss", () => access.getEntry("posts", "post-9999"));
  bench("resolveReference", () =>
    access.resolveReference({ collection: "authors", id: "author-7" }));
  bench("getCollection localized selection (1000 entries, cached)", () =>
    localizedAccess.getCollection("posts", "ja"));
  let shortRenderCount = 0;
  bench("renderMarkdown 200 distinct short posts (uncached)", () => {
    shortRenderCount += 1;
    for (const shortBody of shortBodies) {
      renderMarkdown(`${shortBody}\n${shortRenderCount}`);
    }
  });
  bench("renderMarkdown 200 distinct short posts (cached)", () => {
    for (const shortBody of shortBodies) {
      renderMarkdown(shortBody);
    }
  });
  bench("parseFrontmatter (typical post)", () => parseFrontmatter(frontmatterSource, "post.md"));
  bench("parseFrontmatter (large body)", () => parseFrontmatter(largeFrontmatterSource, "post.md"));
  bench("renderMarkdown (typical post, cached)", () => renderMarkdown(body));
  let renderCount = 0;
  bench("renderMarkdown (typical post, uncached)", () => {
    renderCount += 1;
    return renderMarkdown(`${body}\n${renderCount}`);
  });
  bench("parseYaml (small mapping)", () => parseYaml(yamlSource, "author.yaml"));
  bench("parseYaml (sequence of 200 mappings)", () => parseYaml(yamlSequence, "items.yaml"));
  bench("contentModuleSource (1000 posts, 50 authors)", () =>
    contentModuleSource({ content: collected }));
  bench("collectContentData (200 posts, 20 authors, warm render cache)", async () =>
    collectContentData({ declaration: collections, root }));
});

await run();
rmSync(root, { force: true, recursive: true });

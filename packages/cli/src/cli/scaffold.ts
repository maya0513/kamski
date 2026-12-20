import { existsSync, readFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { writeFileWithDirs } from "@kamski-js/core/node";
import { dirname, join } from "node:path";
import { COUNTER_SOURCE, LAYOUT_SOURCE, readmeSource, STYLE_SOURCE } from "./scaffold-sources.ts";

const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/u;

export function ownPackageVersion(startDir: string): string {
  let dir = startDir;
  for (;;) {
    const candidate = join(dir, "package.json");
    if (existsSync(candidate)) {
      const parsed: unknown = JSON.parse(readFileSync(candidate, "utf8"));
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "name" in parsed &&
        "version" in parsed
      ) {
        const { name, version } = parsed;
        if (name === "@kamski-js/cli" && typeof version === "string") {
          return version;
        }
      }
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        "the @kamski-js/cli package.json is missing beside the cli entry: reinstall @kamski-js/cli",
      );
    }
    dir = parent;
  }
}

function packageJsonSource(name: string, version: string): string {
  return `${JSON.stringify(
    {
      name,
      version: "0.1.0",
      private: true,
      type: "module",
      imports: { "#kamski/*": "./.kamski/*.ts" },
      scripts: {
        analyze: "kamski analyze",
        build: "kamski build",
        check: "kamski check",
        "build:workers": "cd .kamski/internal/cloudflare && cf build",
        dev: "kamski dev",
        "dev:workers": "cd .kamski/internal/cloudflare && cf dev",
        start: "kamski start",
        typecheck: "tsc --noEmit",
      },
      dependencies: {
        "@kamski-js/backend": `^${version}`,
        "@kamski-js/content": `^${version}`,
        "@kamski-js/core": `^${version}`,
        "@kamski-js/frontend": `^${version}`,
        "@kamski-js/i18n": `^${version}`,
        "@kamski-js/stores": `^${version}`,
        "@kamski-js/validation": `^${version}`,
        "@preact/signals": "^2.12.0",
        preact: "^11.3.0",
      },
      devDependencies: {
        "@kamski-js/cli": `^${version}`,
        "@types/node": "^26.6.12",
        cf: "^1.1.0",
        typescript: "^7.0.2",
        wrangler: "^4.173.1",
      },
    },
    null,
    2,
  )}\n`;
}

const TSCONFIG_SOURCE = `${JSON.stringify(
  {
    compilerOptions: {
      allowImportingTsExtensions: true,
      exactOptionalPropertyTypes: true,
      incremental: true,
      jsx: "react-jsx",
      jsxImportSource: "preact",
      lib: ["ESNext", "DOM", "DOM.Iterable"],
      module: "ESNext",
      moduleResolution: "bundler",
      noEmit: true,
      noUncheckedIndexedAccess: true,
      skipLibCheck: true,
      strict: true,
      target: "ESNext",
      tsBuildInfoFile: "./node_modules/.cache/kamski/tsconfig.tsbuildinfo",
      types: ["node"],
    },
    include: [
      "*.ts",
      "*.tsx",
      "routes/**/*",
      "endpoints/**/*",
      "islands/**/*",
      "components/**/*",
      "feeds/**/*",
      "messages/**/*",
      "server/**/*",
      "lib/**/*",
      ".kamski/**/*",
    ],
  },
  null,
  2,
)}\n`;

function configSource(name: string): string {
  return [
    "/**",
    " * Build configuration: title, directories, Cloudflare bindings, and",
    " * framework behavior. Runtime composition lives in kamski.server.ts and",
    " * content declarations live in kamski.content.ts.",
    " */",
    'import { defineConfig } from "@kamski-js/frontend";',
    "",
    `export default defineConfig({ title: ${JSON.stringify(name)} });`,
    "",
  ].join("\n");
}

const INDEX_PAGE_SOURCE = [
  'import Counter from "../islands/Counter.tsx";',
  "",
  "export default function Home() {",
  "  return (",
  "    <main>",
  "      <h1>Welcome to kamski</h1>",
  "      <p>Hello, kamski.</p>",
  "      <p>Edit routes/index.tsx to start building.</p>",
  '      <p>Open <a href="/now">/now</a> for a page rendered on the server.</p>',
  '      <p>Open <a href="/posts/hello">/posts/hello</a> for a page enumerated from the posts content collection at build time.</p>',
  "      <Counter initial={0} />",
  "    </main>",
  "  );",
  "}",
  "",
].join("\n");

const NOW_PAGE_SOURCE = [
  'import { definePage } from "@kamski-js/frontend";',
  "",
  "export const page = definePage({",
  '  render: "server",',
  "  load() {",
  "    return { now: new Date().toISOString() };",
  "  },",
  "});",
  "",
  "export default function Now(props: { now: string }) {",
  "  return (",
  "    <main>",
  "      <h1>Now</h1>",
  "      <p>Rendered on the server at {props.now}</p>",
  "    </main>",
  "  );",
  "}",
  "",
].join("\n");

const CONTENT_FILE_SOURCE = [
  "/**",
  " * Content declarations: collection directories and schemas. The build",
  " * validates every entry and generates the typed #kamski/content module.",
  " */",
  'import { v } from "@kamski-js/validation";',
  'import { defineCollection, defineCollections } from "@kamski-js/content";',
  "",
  "export default defineCollections({",
  "  posts: defineCollection({",
  '    type: "content", trust: "author", runtime: "build",',
  '    dir: "content/posts",',
  "    schema: v.object({ title: v.string() }),",
  "  }),",
  "});",
  "",
].join("\n");

const POST_PAGE_SOURCE = [
  'import { definePage, notFound, type LoadContext, type PageProps } from "@kamski-js/frontend";',
  'import { getCollection, getEntry } from "#kamski/content";',
  "",
  "export const page = definePage({",
  '  render: "static",',
  "  getStaticPaths() {",
  '    return getCollection("posts").map((post) => ({ params: { slug: post.id } }));',
  "  },",
  "  load({ params }: LoadContext) {",
  '    const post = getEntry("posts", params.slug ?? "");',
  "    return post === undefined ? notFound() : { post };",
  "  },",
  "  title: (props) => props.post.data.title,",
  "});",
  "",
  "export default function PostPage(props: PageProps<typeof page>) {",
  "  return (",
  "    <main>",
  "      <h1>{props.post.data.title}</h1>",
  "      <div dangerouslySetInnerHTML={{ __html: props.post.html }} />",
  "    </main>",
  "  );",
  "}",
  "",
].join("\n");

const HELLO_POST_SOURCE = ["---", "title: Hello", "---", "", "# Hello", "", "First post.", ""].join(
  "\n",
);

const SECOND_POST_SOURCE = [
  "---",
  "title: Second post",
  "---",
  "",
  "# Second post",
  "",
  "Another entry.",
  "",
].join("\n");

const HEALTH_ENDPOINT_SOURCE = [
  'import { defineEndpoint } from "@kamski-js/backend";',
  'import { v } from "@kamski-js/validation";',
  "",
  "export default defineEndpoint(",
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
  " * Runtime composition. The object createCtx returns is handed to endpoint",
  " * handlers and page load functions as the same ctx.",
  " *",
  " * createCtx also runs at build time, so keep it cheap and safe anywhere:",
  " * defer heavy work and secret access behind lazy values in the ctx.",
  " *",
  " * server.site is the base URL declared as site in kamski.config.ts, or the",
  " * value of the environment variable named by siteOverrideEnv when that is",
  " * declared and set. Pass it to absoluteSiteUrl for links that leave the app.",
  " */",
  'import { defineServer, type ServerContext } from "@kamski-js/frontend";',
  "",
  "export interface AppCtx {",
  "  loadSecret: () => string;",
  "  site: string | undefined;",
  "}",
  "",
  "export function createCtx(_env: unknown, server?: ServerContext): AppCtx {",
  "  return {",
  "    site: server?.site,",
  "    loadSecret: () => {",
  "      const secret = process.env.APP_SECRET;",
  "      if (secret === undefined || secret.length < 32) {",
  '        throw new Error("APP_SECRET must be set to at least 32 characters: set it in the environment");',
  "      }",
  "      return secret;",
  "    },",
  "  };",
  "}",
  "",
  "export default defineServer<AppCtx>({ createCtx });",
  "",
].join("\n");

export async function scaffoldProject(name: string, parentDir: string): Promise<string[]> {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(
      `invalid project name ${JSON.stringify(name)}: use lowercase letters, digits, ".", "_" and "-", starting with a letter or digit, as in "my-app"`,
    );
  }
  const target = join(parentDir, name);
  const existingStat = await stat(target).catch(() => null);
  if (existingStat !== null && !existingStat.isDirectory()) {
    throw new Error(
      `path already exists and is not a directory: ${target}: choose another project name`,
    );
  }
  if (existingStat !== null) {
    const existing = await readdir(target);
    if (existing.length > 0) {
      throw new Error(
        `directory already exists and is not empty: ${target}: choose another project name, or empty the directory`,
      );
    }
  }
  const version = ownPackageVersion(import.meta.dirname);
  const files: { path: string; source: string }[] = [
    { path: "package.json", source: packageJsonSource(name, version) },
    { path: "README.md", source: readmeSource(name) },
    { path: "tsconfig.json", source: TSCONFIG_SOURCE },
    { path: "kamski.config.ts", source: configSource(name) },
    { path: "kamski.content.ts", source: CONTENT_FILE_SOURCE },
    { path: join("routes", "_layout.tsx"), source: LAYOUT_SOURCE },
    { path: join("routes", "index.tsx"), source: INDEX_PAGE_SOURCE },
    { path: join("islands", "Counter.tsx"), source: COUNTER_SOURCE },
    { path: join("public", "style.css"), source: STYLE_SOURCE },
    { path: join("routes", "now.tsx"), source: NOW_PAGE_SOURCE },
    { path: join("routes", "posts", "[slug].tsx"), source: POST_PAGE_SOURCE },
    { path: join("content", "posts", "hello.md"), source: HELLO_POST_SOURCE },
    { path: join("content", "posts", "second.md"), source: SECOND_POST_SOURCE },
    { path: join("endpoints", "health.ts"), source: HEALTH_ENDPOINT_SOURCE },
    { path: "kamski.server.ts", source: SERVER_FILE_SOURCE },
    {
      path: ".gitignore",
      source:
        "node_modules/\ndist/\n.kamski/\n.kamski-cloudflare-stash/\n.env*\n!.env.example\n.dev.vars*\n.wrangler/\n.data/\n",
    },
    {
      path: "pnpm-workspace.yaml",
      source: "minimumReleaseAge: 1440\nallowBuilds:\n  esbuild: true\n  workerd: true\n",
    },
  ];
  await Promise.all(
    files.map(async (file) => {
      await writeFileWithDirs(join(target, file.path), file.source);
    }),
  );
  return files.map((file) => file.path);
}

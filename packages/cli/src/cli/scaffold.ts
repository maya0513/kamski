import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isRecord } from "../build/shared.ts";

export function ownPackageVersion(start: string = import.meta.dirname): string {
  let current = start;
  for (;;) {
    const file = join(current, "package.json");
    if (existsSync(file)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
        if (
          isRecord(parsed) &&
          parsed.name === "@kamski-js/cli" &&
          typeof parsed.version === "string"
        ) {
          return parsed.version;
        }
      } catch {}
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error(
        "the @kamski-js/cli package.json is missing beside the cli entry: reinstall @kamski-js/cli",
      );
    }
    current = parent;
  }
}

function packageJson(name: string, version: string): string {
  const range = `^${version}`;
  return `${JSON.stringify(
    {
      dependencies: {
        "@kamski-js/backend": range,
        "@kamski-js/content": range,
        "@kamski-js/core": range,
        "@kamski-js/frontend": range,
        "@kamski-js/i18n": range,
        "@kamski-js/stores": range,
        "@kamski-js/validation": range,
        "@preact/signals": "^2.12.0",
        preact: "^11.3.0",
      },
      devDependencies: {
        "@kamski-js/cli": range,
        "@types/node": "^26.6.12",
        cf: "^1.1.0",
        typescript: "^7.0.2",
        wrangler: "^4.173.1",
      },
      imports: { "#kamski/*": "./.kamski/*.ts" },
      name,
      private: true,
      scripts: {
        analyze: "kamski analyze",
        build: "kamski build",
        "build:workers": "cd .kamski/internal/cloudflare && cf build",
        check: "kamski check",
        dev: "kamski dev",
        "dev:workers": "cd .kamski/internal/cloudflare && cf dev",
        start: "kamski start",
        typecheck: "tsc --noEmit",
      },
      type: "module",
      version: "0.1.0",
    },
    null,
    2,
  )}\n`;
}

function tsconfigJson(): string {
  return `${JSON.stringify(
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
}

function templateFiles(name: string): [string, string][] {
  const version = ownPackageVersion();
  return [
    ["package.json", packageJson(name, version)],
    [
      "README.md",
      `# ${name}\n\nA kamski app.\n\n## Develop\n\n\`\`\`sh\npnpm install\npnpm dev\n\`\`\`\n\n## Build\n\n\`\`\`sh\npnpm build\npnpm start\n\`\`\`\n`,
    ],
    ["tsconfig.json", tsconfigJson()],
    [
      "kamski.config.ts",
      `/**\n * Build configuration: title, directories, Cloudflare bindings, and\n * framework behavior. Runtime composition lives in kamski.server.ts and\n * content declarations live in kamski.content.ts.\n */\nimport { defineConfig } from "@kamski-js/frontend";\n\nexport default defineConfig({ title: ${JSON.stringify(name)} });\n`,
    ],
    [
      "kamski.content.ts",
      '/**\n * Content declarations: collection directories and schemas. The build\n * validates every entry and generates the typed #kamski/content module.\n */\nimport { v } from "@kamski-js/validation";\nimport { defineCollection, defineCollections } from "@kamski-js/content";\n\nexport default defineCollections({\n  posts: defineCollection({\n    type: "content", trust: "author", runtime: "build",\n    dir: "content/posts",\n    schema: v.object({ title: v.string() }),\n  }),\n});\n',
    ],
    [
      join("routes", "_layout.tsx"),
      'import type { LayoutProps } from "@kamski-js/frontend";\n\nexport default function Layout(props: LayoutProps) {\n  return (\n    <div>\n      <header>\n        <a href="/">Home</a>\n      </header>\n      {props.children}\n    </div>\n  );\n}\n',
    ],
    [
      join("routes", "index.tsx"),
      'import Counter from "../islands/Counter.tsx";\n\nexport default function Home() {\n  return (\n    <main>\n      <h1>Welcome to kamski</h1>\n      <p>Hello, kamski.</p>\n      <p>Edit routes/index.tsx to start building.</p>\n      <p>Open <a href="/now">/now</a> for a page rendered on the server.</p>\n      <p>Open <a href="/posts/hello">/posts/hello</a> for a page enumerated from the posts content collection at build time.</p>\n      <Counter initial={0} />\n    </main>\n  );\n}\n',
    ],
    [
      join("islands", "Counter.tsx"),
      'import { defineIsland } from "@kamski-js/frontend";\nimport { useState } from "preact/hooks";\n\nfunction Counter(props: { initial: number }) {\n  const [count, setCount] = useState(props.initial);\n  return (\n    <button type="button" onClick={() => setCount(count + 1)}>\n      Count: {count}\n    </button>\n  );\n}\n\nexport default defineIsland(Counter, { trigger: "load" });\n',
    ],
    [
      join("public", "style.css"),
      "body {\n  font-family: system-ui, sans-serif;\n  margin: 2rem;\n}\n",
    ],
    [
      join("routes", "now.tsx"),
      'import { definePage } from "@kamski-js/frontend";\n\nexport const page = definePage({\n  render: "server",\n  load() {\n    return { now: new Date().toISOString() };\n  },\n});\n\nexport default function Now(props: { now: string }) {\n  return (\n    <main>\n      <h1>Now</h1>\n      <p>Rendered on the server at {props.now}</p>\n    </main>\n  );\n}\n',
    ],
    [
      join("routes", "posts", "[slug].tsx"),
      'import { definePage, notFound, type LoadContext, type PageProps } from "@kamski-js/frontend";\nimport { v } from "@kamski-js/validation";\nimport { getCollection, getEntry } from "#kamski/content";\n\nexport const page = definePage({\n  render: "static",\n  params: v.object({ slug: v.string() }),\n  getStaticPaths() {\n    return getCollection("posts").map((post) => ({ params: { slug: post.id } }));\n  },\n  load({ params }: LoadContext<unknown, string, { slug: string }>) {\n    const post = getEntry("posts", params.slug);\n    return post === undefined ? notFound() : { post };\n  },\n  title: (props) => props.post.data.title,\n});\n\nexport default function PostPage(props: PageProps<typeof page>) {\n  return (\n    <main>\n      <h1>{props.post.data.title}</h1>\n      <div dangerouslySetInnerHTML={{ __html: props.post.html }} />\n    </main>\n  );\n}\n',
    ],
    [join("content", "posts", "hello.md"), "---\ntitle: Hello\n---\n\n# Hello\n\nFirst post.\n"],
    [
      join("content", "posts", "second.md"),
      "---\ntitle: Second post\n---\n\n# Second post\n\nAnother entry.\n",
    ],
    [
      join("endpoints", "health.ts"),
      'import { defineEndpoint } from "@kamski-js/backend";\nimport { v } from "@kamski-js/validation";\n\nexport default defineEndpoint(\n  {\n    auth: "public",\n    method: "GET",\n    output: v.object({ status: v.literal("ok") }),\n    path: "/api/health",\n  },\n  () => ({ status: "ok" as const }),\n);\n',
    ],
    [
      "kamski.server.ts",
      '/**\n * Runtime composition. The object createCtx returns is handed to endpoint\n * handlers and page load functions as the same ctx.\n *\n * createCtx also runs at build time, so keep it cheap and safe anywhere:\n * defer heavy work and secret access behind lazy values in the ctx.\n *\n * server.site is the base URL declared as site in kamski.config.ts, or the\n * value of the environment variable named by siteOverrideEnv when that is\n * declared and set. Pass it to absoluteSiteUrl for links that leave the app.\n */\nimport { defineServer, type ServerContext } from "@kamski-js/frontend";\n\nexport interface AppCtx {\n  loadSecret: () => string;\n  site: string | undefined;\n}\n\nexport function createCtx(_env: unknown, server?: ServerContext): AppCtx {\n  return {\n    site: server?.site,\n    loadSecret: () => {\n      const secret = process.env.APP_SECRET;\n      if (secret === undefined || secret.length < 32) {\n        throw new Error("APP_SECRET must be set to at least 32 characters: set it in the environment");\n      }\n      return secret;\n    },\n  };\n}\n\nexport default defineServer<AppCtx>({ createCtx });\n',
    ],
    [
      ".gitignore",
      "node_modules/\ndist/\n.kamski/\n.kamski-cloudflare-stash/\n.env*\n!.env.example\n.dev.vars*\n.wrangler/\n.data/\n",
    ],
    ["pnpm-workspace.yaml", "packages: []\n"],
  ];
}

export async function scaffoldProject(name: string, parent: string): Promise<string[]> {
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(name)) {
    throw new Error(
      `invalid project name ${JSON.stringify(name)}: use lowercase letters, digits, and dashes, starting with a letter or digit`,
    );
  }
  const root = join(parent, name);
  if (existsSync(root)) {
    if (!statSync(root).isDirectory()) {
      throw new Error(`path already exists and is not a directory: ${root}`);
    }
    if (readdirSync(root).length > 0) {
      throw new Error(`directory already exists and is not empty: ${root}`);
    }
  }
  const written: string[] = [];
  for (const [file, content] of templateFiles(name)) {
    const target = join(root, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
    written.push(file);
  }
  return written;
}

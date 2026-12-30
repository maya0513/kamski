import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "./build/build.ts";
import { ownPackageVersion, scaffoldProject } from "./cli/scaffold.ts";
import { here, linkWorkspacePackages } from "./fixture.test-helpers.ts";

const ownVersion = (
  JSON.parse(await readFile(join(here, "..", "package.json"), "utf8")) as { version: string }
).version;

async function tempParent(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "kamski-scaffold-"));
  return dir;
}

describe("scaffoldProject", () => {
  it("writes the minimal project files", async () => {
    const parent = await tempParent();
    const written = await scaffoldProject("my-app", parent);
    expect(written).toEqual([
      "package.json",
      "README.md",
      "tsconfig.json",
      "kamski.config.ts",
      "kamski.content.ts",
      join("routes", "_layout.tsx"),
      join("routes", "index.tsx"),
      join("islands", "Counter.tsx"),
      join("public", "style.css"),
      join("routes", "now.tsx"),
      join("routes", "posts", "[slug].tsx"),
      join("content", "posts", "hello.md"),
      join("content", "posts", "second.md"),
      join("endpoints", "health.ts"),
      "kamski.server.ts",
      ".gitignore",
      "pnpm-workspace.yaml",
    ]);
    const pkg = JSON.parse(await readFile(join(parent, "my-app", "package.json"), "utf8")) as {
      name: string;
      private: boolean;
      scripts: Record<string, string>;
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.name).toBe("my-app");
    expect(pkg.private).toBe(true);
    expect((pkg as { imports?: unknown }).imports).toEqual({ "#kamski/*": "./.kamski/*.ts" });
    expect(pkg.scripts).toEqual({
      analyze: "kamski analyze",
      build: "kamski build",
      check: "kamski check",
      "build:workers": "cd .kamski/internal/cloudflare && cf build",
      dev: "kamski dev",
      "dev:workers": "cd .kamski/internal/cloudflare && cf dev",
      start: "kamski start",
      typecheck: "tsc --noEmit",
    });
    expect(pkg.devDependencies).toEqual({
      "@kamski-js/cli": `^${ownVersion}`,
      "@types/node": "^26.6.12",
      cf: "^1.1.0",
      typescript: "^7.0.2",
      wrangler: "^4.173.1",
    });
    expect(pkg.dependencies["@kamski-js/frontend"]).toBe(`^${ownVersion}`);
    expect(pkg.dependencies["@kamski-js/backend"]).toBe(`^${ownVersion}`);
    expect(pkg.dependencies["@kamski-js/core"]).toBe(`^${ownVersion}`);
    const config = await readFile(join(parent, "my-app", "kamski.config.ts"), "utf8");
    expect(config).toContain('defineConfig({ title: "my-app" })');
    const page = await readFile(join(parent, "my-app", "routes", "index.tsx"), "utf8");
    expect(page).toContain("Welcome to kamski");
    const now = await readFile(join(parent, "my-app", "routes", "now.tsx"), "utf8");
    expect(now).toContain('render: "server"');
    const endpoint = await readFile(join(parent, "my-app", "endpoints", "health.ts"), "utf8");
    expect(endpoint).toContain('path: "/api/health"');
    const server = await readFile(join(parent, "my-app", "kamski.server.ts"), "utf8");
    expect(server).toContain("export function createCtx(_env: unknown, server?: ServerContext)");
    const content = await readFile(join(parent, "my-app", "kamski.content.ts"), "utf8");
    expect(content).toContain("defineCollections({");
    expect(content).toContain('dir: "content/posts"');
    const hello = await readFile(join(parent, "my-app", "content", "posts", "hello.md"), "utf8");
    expect(hello).toContain("title: Hello");
  });

  it("builds a scaffolded project and enumerates the post pages from the collection", async () => {
    const parent = await mkdtemp(join(here, ".tmp-"));
    await scaffoldProject("my-app", parent);
    const root = join(parent, "my-app");
    await linkWorkspacePackages(root, ["frontend", "backend", "core", "cli", "validation"]);
    const result = await buildApp(root);
    expect(result.written).toContain("dist/posts/hello/index.html");
    expect(result.written).toContain("dist/posts/second/index.html");
    const hello = await readFile(join(root, "dist", "posts", "hello", "index.html"), "utf8");
    expect(hello).toContain("Hello");
    expect(hello).toContain("First post.");
  });

  it("accepts an existing empty directory", async () => {
    const parent = await tempParent();
    await mkdir(join(parent, "empty-app"));
    await expect(scaffoldProject("empty-app", parent)).resolves.toHaveLength(17);
  });

  it("refuses a non-empty existing directory", async () => {
    const parent = await tempParent();
    await mkdir(join(parent, "taken"));
    await writeFile(join(parent, "taken", "keep.txt"), "x");
    await expect(scaffoldProject("taken", parent)).rejects.toThrow(
      "directory already exists and is not empty",
    );
  });

  it("refuses an existing path that is a file", async () => {
    const parent = await tempParent();
    await writeFile(join(parent, "taken"), "x");
    await expect(scaffoldProject("taken", parent)).rejects.toThrow(
      "path already exists and is not a directory",
    );
  });

  it("writes a .gitignore for generated and installed output", async () => {
    const parent = await tempParent();
    await scaffoldProject("my-app", parent);
    await expect(readFile(join(parent, "my-app", ".gitignore"), "utf8")).resolves.toBe(
      "node_modules/\ndist/\n.kamski/\n.kamski-cloudflare-stash/\n.env*\n!.env.example\n.dev.vars*\n.wrangler/\n.data/\n",
    );
  });

  it("rejects names that could escape the parent directory", async () => {
    const parent = await tempParent();
    const names = [
      "",
      ".",
      "..",
      "../evil",
      "a/b",
      String.raw`a\b`,
      "-leading",
      "white space",
      "My-App",
    ];
    await Promise.all(
      names.map(async (name) => {
        await expect(scaffoldProject(name, parent)).rejects.toThrow("invalid project name");
      }),
    );
  });
});

describe("scaffoldProject template contents", () => {
  it("writes the exact template contents", async () => {
    const parent = await tempParent();
    await scaffoldProject("my-app", parent);
    const root = join(parent, "my-app");
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    expect(pkg).toEqual({
      dependencies: {
        "@kamski-js/backend": `^${ownVersion}`,
        "@kamski-js/content": `^${ownVersion}`,
        "@kamski-js/core": `^${ownVersion}`,
        "@kamski-js/frontend": `^${ownVersion}`,
        "@kamski-js/i18n": `^${ownVersion}`,
        "@kamski-js/stores": `^${ownVersion}`,
        "@kamski-js/validation": `^${ownVersion}`,
        "@preact/signals": "^2.12.0",
        preact: "^11.3.0",
      },
      devDependencies: {
        "@kamski-js/cli": `^${ownVersion}`,
        "@types/node": "^26.6.12",
        cf: "^1.1.0",
        typescript: "^7.0.2",
        wrangler: "^4.173.1",
      },
      imports: { "#kamski/*": "./.kamski/*.ts" },
      name: "my-app",
      private: true,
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
      type: "module",
      version: "0.1.0",
    });
    const tsconfig: unknown = JSON.parse(await readFile(join(root, "tsconfig.json"), "utf8"));
    expect(tsconfig).toEqual({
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
    });
    await expect(readFile(join(root, "kamski.config.ts"), "utf8")).resolves.toBe(
      "/**\n * Build configuration: title, directories, Cloudflare bindings, and\n * framework behavior. Runtime composition lives in kamski.server.ts and\n * content declarations live in kamski.content.ts.\n */\n" +
        'import { defineConfig } from "@kamski-js/frontend";\n\nexport default defineConfig({ title: "my-app" });\n',
    );
    await expect(readFile(join(root, "routes", "index.tsx"), "utf8")).resolves.toBe(
      'import Counter from "../islands/Counter.tsx";\n\nexport default function Home() {\n  return (\n    <main>\n      <h1>Welcome to kamski</h1>\n      <p>Hello, kamski.</p>\n      <p>Edit routes/index.tsx to start building.</p>\n      <p>Open <a href="/now">/now</a> for a page rendered on the server.</p>\n      <p>Open <a href="/posts/hello">/posts/hello</a> for a page enumerated from the posts content collection at build time.</p>\n      <Counter initial={0} />\n    </main>\n  );\n}\n',
    );
    await expect(readFile(join(root, "routes", "now.tsx"), "utf8")).resolves.toBe(
      'import { definePage } from "@kamski-js/frontend";\n\nexport const page = definePage({\n  render: "server",\n  load() {\n    return { now: new Date().toISOString() };\n  },\n});\n\nexport default function Now(props: { now: string }) {\n  return (\n    <main>\n      <h1>Now</h1>\n      <p>Rendered on the server at {props.now}</p>\n    </main>\n  );\n}\n',
    );
    await expect(readFile(join(root, "routes", "posts", "[slug].tsx"), "utf8")).resolves.toBe(
      'import { definePage, notFound, type LoadContext, type PageProps } from "@kamski-js/frontend";\nimport { v } from "@kamski-js/validation";\nimport { getCollection, getEntry } from "#kamski/content";\n\nexport const page = definePage({\n  render: "static",\n  params: v.object({ slug: v.string() }),\n  getStaticPaths() {\n    return getCollection("posts").map((post) => ({ params: { slug: post.id } }));\n  },\n  load({ params }: LoadContext<unknown, string, { slug: string }>) {\n    const post = getEntry("posts", params.slug);\n    return post === undefined ? notFound() : { post };\n  },\n  title: (props) => props.post.data.title,\n});\n\nexport default function PostPage(props: PageProps<typeof page>) {\n  return (\n    <main>\n      <h1>{props.post.data.title}</h1>\n      <div dangerouslySetInnerHTML={{ __html: props.post.html }} />\n    </main>\n  );\n}\n',
    );
    await expect(readFile(join(root, "kamski.content.ts"), "utf8")).resolves.toBe(
      "/**\n * Content declarations: collection directories and schemas. The build\n * validates every entry and generates the typed #kamski/content module.\n */\n" +
        'import { v } from "@kamski-js/validation";\nimport { defineCollection, defineCollections } from "@kamski-js/content";\n\nexport default defineCollections({\n  posts: defineCollection({\n    type: "content", trust: "author", runtime: "build",\n    dir: "content/posts",\n    schema: v.object({ title: v.string() }),\n  }),\n});\n',
    );
    await expect(readFile(join(root, "content", "posts", "hello.md"), "utf8")).resolves.toBe(
      "---\ntitle: Hello\n---\n\n# Hello\n\nFirst post.\n",
    );
    await expect(readFile(join(root, "content", "posts", "second.md"), "utf8")).resolves.toBe(
      "---\ntitle: Second post\n---\n\n# Second post\n\nAnother entry.\n",
    );
    await expect(readFile(join(root, "endpoints", "health.ts"), "utf8")).resolves.toBe(
      'import { defineEndpoint } from "@kamski-js/backend";\nimport { v } from "@kamski-js/validation";\n\nexport default defineEndpoint(\n  {\n    auth: "public",\n    method: "GET",\n    output: v.object({ status: v.literal("ok") }),\n    path: "/api/health",\n  },\n  () => ({ status: "ok" as const }),\n);\n',
    );
    await expect(readFile(join(root, "kamski.server.ts"), "utf8")).resolves.toBe(
      "/**\n * Runtime composition. The object createCtx returns is handed to endpoint\n * handlers and page load functions as the same ctx.\n *\n * createCtx also runs at build time, so keep it cheap and safe anywhere:\n * defer heavy work and secret access behind lazy values in the ctx.\n *\n * server.site is the base URL declared as site in kamski.config.ts, or the\n * value of the environment variable named by siteOverrideEnv when that is\n * declared and set. Pass it to absoluteSiteUrl for links that leave the app.\n */\n" +
        'import { defineServer, type ServerContext } from "@kamski-js/frontend";\n\nexport interface AppCtx {\n  loadSecret: () => string;\n  site: string | undefined;\n}\n\nexport function createCtx(_env: unknown, server?: ServerContext): AppCtx {\n  return {\n    site: server?.site,\n    loadSecret: () => {\n      const secret = process.env.APP_SECRET;\n      if (secret === undefined || secret.length < 32) {\n        throw new Error("APP_SECRET must be set to at least 32 characters: set it in the environment");\n      }\n      return secret;\n    },\n  };\n}\n\nexport default defineServer<AppCtx>({ createCtx });\n',
    );
  });
});

async function versionTree(innerPackageJson: string | null): Promise<string> {
  const parent = await tempParent();
  await writeFile(
    join(parent, "package.json"),
    JSON.stringify({ name: "@kamski-js/cli", version: "9.9.9" }),
  );
  const start = join(parent, "dist", "cli");
  await mkdir(start, { recursive: true });
  if (innerPackageJson !== null) {
    await writeFile(join(parent, "dist", "package.json"), innerPackageJson);
  }
  return start;
}

describe("ownPackageVersion", () => {
  it("finds the package version from a nested directory", async () => {
    expect(ownPackageVersion(await versionTree(null))).toBe("9.9.9");
  });

  it("skips package.json files that are not this package", async () => {
    const cases = [
      JSON.stringify({ name: "other", version: "1.0.0" }),
      JSON.stringify({ name: "@kamski-js/cli", version: 42 }),
      JSON.stringify({ version: "1.0.0" }),
      JSON.stringify({ name: "other" }),
      "42",
      "null",
    ];
    await Promise.all(
      cases.map(async (inner) => {
        expect(ownPackageVersion(await versionTree(inner))).toBe("9.9.9");
      }),
    );
  });

  it("throws when no matching package.json exists up to the root", async () => {
    const parent = await tempParent();
    expect(() => ownPackageVersion(parent)).toThrow(
      "the @kamski-js/cli package.json is missing beside the cli entry: reinstall @kamski-js/cli",
    );
  });
});

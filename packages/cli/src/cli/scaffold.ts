import { existsSync, readFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { writeFileWithDirs } from "@kamski-js/core/node";
import { dirname, join } from "node:path";
import {
  configSource,
  CONTENT_FILE_SOURCE,
  COUNTER_SOURCE,
  HEALTH_ENDPOINT_SOURCE,
  HELLO_POST_SOURCE,
  INDEX_PAGE_SOURCE,
  LAYOUT_SOURCE,
  NOW_PAGE_SOURCE,
  packageJsonSource,
  POST_PAGE_SOURCE,
  readmeSource,
  SECOND_POST_SOURCE,
  SERVER_FILE_SOURCE,
  STYLE_SOURCE,
  TSCONFIG_SOURCE,
} from "./scaffold-sources.ts";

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

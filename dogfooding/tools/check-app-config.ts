import { readFileSync } from "node:fs";
import { join } from "node:path";

const apps = ["articles", "catalog", "shop", "live", "upload", "admin", "library"];
const interopApps = ["interop-hono", "interop-astro", "interop-tailwind", "interop-openapi"];
const sharedFiles = ["tsconfig.json", "vite.config.ts", ".gitignore"];
const dogfoodingRoot = join(import.meta.dirname, "..");
const errors: string[] = [];

function readAppFile(app: string, file: string): string {
  return readFileSync(join(dogfoodingRoot, app, file), "utf8");
}

for (const file of sharedFiles) {
  const [first, ...rest] = apps;
  const expected = readAppFile(first as string, file);
  for (const app of rest) {
    if (readAppFile(app, file) !== expected) {
      errors.push(`${app}/${file} differs from ${first}/${file}`);
    }
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonical(entry)).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

interface AppPackage {
  dependencies?: Record<string, string>;
  name?: string;
  scripts?: Record<string, string>;
  [key: string]: unknown;
}

const ports = new Map<string, string>();
let expectedPackage: string | undefined;
let sharedDependencies: Record<string, string> | undefined;
for (const app of apps) {
  const pkg = JSON.parse(readAppFile(app, "package.json")) as AppPackage;
  if (pkg.name !== `@kamski-dogfooding/${app}`) {
    errors.push(`${app}/package.json name is ${String(pkg.name)}`);
  }
  for (const script of ["smoke:celld", "smoke:workerd"]) {
    const command = pkg.scripts?.[script] ?? "";
    const port = / (\d+)$/.exec(command)?.[1];
    if (port === undefined) {
      errors.push(`${app}/package.json ${script} has no port: ${command}`);
    } else if (ports.has(port)) {
      errors.push(`${app}/package.json ${script} port ${port} is also used by ${ports.get(port)}`);
    } else {
      ports.set(port, `${app} ${script}`);
    }
    if (pkg.scripts !== undefined) {
      pkg.scripts[script] = command.replace(/ \d+$/, " <port>");
    }
  }
  delete pkg.name;
  if (sharedDependencies === undefined) {
    sharedDependencies = { ...pkg.dependencies };
  } else {
    for (const [dependency, version] of Object.entries(sharedDependencies)) {
      if (pkg.dependencies?.[dependency] !== version) {
        errors.push(
          `${app}/package.json dependency ${dependency} differs from the shared ${version}`,
        );
      }
    }
  }
  pkg.dependencies = { ...sharedDependencies };
  const normalized = canonical(pkg);
  if (expectedPackage === undefined) {
    expectedPackage = normalized;
  } else if (normalized !== expectedPackage) {
    errors.push(`${app}/package.json differs from the other apps beyond name and smoke ports`);
  }
}

const sharedModuleGroups: { apps: string[]; files: string[] }[] = [
  { apps: ["shop", "live", "upload", "admin", "library"], files: ["deferred-sessions.ts", "env-secrets.ts"] },
  {
    apps: ["shop", "upload", "admin", "library"],
    files: ["login-rate-limit.ts", "passwords.ts"],
  },
];
for (const group of sharedModuleGroups) {
  const [first, ...rest] = group.apps;
  for (const file of group.files) {
    const expected = readAppFile(first as string, file);
    for (const app of rest) {
      if (readAppFile(app, file) !== expected) {
        errors.push(`${app}/${file} differs from ${first}/${file}`);
      }
    }
  }
}

const domHelperApps = ["catalog", "live", "shop", "upload", "admin", "library"];
const domHelperBlocks = new Map<string, { app: string; block: string }>();
for (const app of domHelperApps) {
  const source = readAppFile(app, "test/dom-helpers.ts");
  for (const chunk of source.split(/^(?=export )/mu).slice(1)) {
    const name = /^export (?:async function|function|interface) (\w+)/u.exec(chunk)?.[1];
    if (name === undefined) {
      errors.push(`${app}/test/dom-helpers.ts has an unrecognized export block`);
      continue;
    }
    const block = chunk.trimEnd();
    const seen = domHelperBlocks.get(name);
    if (seen === undefined) {
      domHelperBlocks.set(name, { app, block });
    } else if (seen.block !== block) {
      errors.push(
        `${app}/test/dom-helpers.ts ${name} differs from ${seen.app}/test/dom-helpers.ts`,
      );
    }
  }
}

for (const app of interopApps) {
  const pkg = JSON.parse(readAppFile(app, "package.json")) as AppPackage;
  if (pkg.name !== `@kamski-dogfooding/${app}`) {
    errors.push(`${app}/package.json name is ${String(pkg.name)}`);
  }
  for (const script of ["build", "typecheck", "test", "smoke"]) {
    if (pkg.scripts?.[script] === undefined) {
      errors.push(`${app}/package.json has no ${script} script`);
    }
  }
}

if (errors.length > 0) {
  for (const error of errors) {
    console.error(`app config mismatch: ${error}`);
  }
  process.exit(1);
}
console.log(
  `app config ok: ${apps.length} apps share tsconfig.json, vite.config.ts, .gitignore and ` +
    `package.json shape; shared auth modules agree across their apps; dom-helpers exports ` +
    `agree across ${domHelperApps.length} apps; ${interopApps.length} interop apps carry the ` +
    `standard scripts`,
);

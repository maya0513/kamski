import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dogfoodingRoot = join(import.meta.dirname, "..");
const appList = JSON.parse(readFileSync(join(dogfoodingRoot, "apps.json"), "utf8")) as {
  apps: { name: string; browserPort: number; celld: boolean }[];
  interopApps: string[];
};
const apps = appList.apps.map((app) => app.name);
const interopApps = appList.interopApps;
const sharedFiles = ["tsconfig.json", "vite.config.ts", ".gitignore"];
const errors: string[] = [];

const declared = new Set([...apps, ...interopApps, "browser-tests", "scripts"]);
const dogfoodingEntries = readdirSync(dogfoodingRoot, { withFileTypes: true });
const dogfoodingNames = new Set(dogfoodingEntries.map((entry) => entry.name));
for (const entry of dogfoodingEntries) {
  if (entry.isDirectory() && !declared.has(entry.name)) {
    errors.push(`${entry.name} is a dogfooding directory missing from apps.json`);
  }
}
for (const name of [...apps, ...interopApps]) {
  if (!dogfoodingNames.has(name)) {
    errors.push(`${name} is declared in apps.json but has no dogfooding directory`);
  }
}
const browserPorts = new Set<number>();
for (const app of appList.apps) {
  if (browserPorts.has(app.browserPort)) {
    errors.push(`${app.name} browserPort ${app.browserPort} is also used by another app`);
  }
  browserPorts.add(app.browserPort);
}

function readAppFile(app: string, file: string): string {
  return readFileSync(join(dogfoodingRoot, app, file), "utf8");
}

function expectSameFile(appsToCheck: string[], file: string): void {
  const [first, ...rest] = appsToCheck;
  const expected = readAppFile(first as string, file);
  for (const app of rest) {
    if (readAppFile(app, file) !== expected) {
      errors.push(`${app}/${file} differs from ${first}/${file}`);
    }
  }
}

for (const file of sharedFiles) {
  expectSameFile(apps, file);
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

const appSpecificDevDependencies: Record<string, readonly string[]> = {
  articles: ["@expo-google-fonts/zen-kaku-gothic-new"],
};

interface AppPackage {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  name?: string;
  scripts?: Record<string, string>;
  [key: string]: unknown;
}

const ports = new Map<string, string>();
let expectedPackage: string | undefined;
let sharedDependencies: Record<string, string> | undefined;
const browserPortByApp = new Map(appList.apps.map((app) => [app.name, app.browserPort]));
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
      const browserPort = browserPortByApp.get(app) as number;
      const expectedPort = script === "smoke:workerd" ? browserPort - 100 : browserPort + 1000;
      if (Number(port) !== expectedPort) {
        errors.push(
          `${app}/package.json ${script} port ${port} does not follow the browserPort rule (${expectedPort})`,
        );
      }
    }
    if (pkg.scripts !== undefined) {
      pkg.scripts[script] = command.replace(/ \d+$/, " <port>");
    }
  }
  delete pkg.name;
  for (const dependency of appSpecificDevDependencies[app] ?? []) {
    delete pkg.devDependencies?.[dependency];
  }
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
  {
    apps: ["shop", "upload", "admin", "library"],
    files: ["server/passwords.ts", "endpoints/me.ts"],
  },
  {
    apps: ["shop", "upload", "admin", "library", "live"],
    files: ["test/auth-helpers.ts", "test/secret-rotation.test.ts"],
  },
  {
    apps: ["shop", "upload", "library"],
    files: ["endpoints/login.ts"],
  },
  {
    apps: ["shop", "upload", "library", "halls"],
    files: ["endpoints/logout.ts"],
  },
  {
    apps: ["shop", "library"],
    files: ["server/page-cache-store.workers.ts"],
  },
  {
    apps: ["admin", "catalog", "halls", "library", "live", "shop", "upload"],
    files: ["lib/api.ts"],
  },
  {
    apps: ["admin", "catalog", "halls", "library", "live", "upload"],
    files: ["public/style.css"],
  },
];
for (const group of sharedModuleGroups) {
  for (const file of group.files) {
    expectSameFile(group.apps, file);
  }
}

const loginRateLimitApps = ["shop", "upload", "admin", "library"];
function loginRateLimitBlock(app: string): string | undefined {
  return /^ {2}rateLimit: \{[\s\S]*?^ {2}\},$/mu.exec(readAppFile(app, "endpoints/login.ts"))?.[0];
}
const expectedLoginRateLimit = loginRateLimitBlock(loginRateLimitApps[0] as string);
if (expectedLoginRateLimit === undefined) {
  errors.push(`${loginRateLimitApps[0]}/endpoints/login.ts has no rateLimit declaration`);
}
for (const app of loginRateLimitApps.slice(1)) {
  if (loginRateLimitBlock(app) !== expectedLoginRateLimit) {
    errors.push(
      `${app}/endpoints/login.ts rateLimit declaration differs from ` +
        `${loginRateLimitApps[0]}/endpoints/login.ts`,
    );
  }
}

const domHelperApps = ["catalog", "live", "shop", "upload", "admin", "library", "halls"];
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
    `package.json shape; shared modules agree across their apps; dom-helpers exports ` +
    `agree across ${domHelperApps.length} apps; ${interopApps.length} interop apps carry the ` +
    `standard scripts`,
);

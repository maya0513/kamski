import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const packageNames = [
  "validation",
  "core",
  "stores",
  "content",
  "i18n",
  "images",
  "backend",
  "frontend",
  "auth",
  "cli",
];

type Manifest = { name: string; version: string } & Record<string, unknown>;

function manifestPath(packageName: string): string {
  return join(root, "packages", packageName, "package.json");
}

function readManifest(packageName: string): Manifest {
  return JSON.parse(readFileSync(manifestPath(packageName), "utf8")) as Manifest;
}

function sharedVersion(): string {
  const versions = packageNames.map((packageName) => readManifest(packageName));
  const [first, ...rest] = versions;
  if (first === undefined || rest.some((entry) => entry.version !== first.version)) {
    const detail = versions.map((entry) => `${entry.name} is ${entry.version}`).join(", ");
    throw new Error(
      `Package versions disagree: ${detail}. All ten packages must share one version to release.`,
    );
  }
  return first.version;
}

function parseVersion(version: string): [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (match === null) {
    throw new Error(`Version ${version} is not a plain x.y.z version.`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isNewer(next: string, current: string): boolean {
  const a = parseVersion(next);
  const b = parseVersion(current);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) {
      return (a[index] ?? 0) > (b[index] ?? 0);
    }
  }
  return false;
}

function prepare(version: string | undefined, dryRun: boolean): void {
  if (version === undefined) {
    throw new Error("Usage: node scripts/release.ts prepare <x.y.z> [--dry-run]");
  }
  const current = sharedVersion();
  if (!isNewer(version, current)) {
    throw new Error(`Version ${version} is not newer than the current version ${current}.`);
  }
  for (const packageName of packageNames) {
    const manifest = readManifest(packageName);
    manifest.version = version;
    if (!dryRun) {
      writeFileSync(manifestPath(packageName), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    console.log(`${manifest.name}: ${current} -> ${version}${dryRun ? " (dry run)" : ""}`);
  }
  console.log(
    [
      "",
      "Next steps:",
      `  git commit -am "chore: release ${version}"`,
      "  git push",
      "  Wait for CI to pass on main.",
      `  git tag v${version}`,
      `  git push origin v${version}`,
      "  The Release workflow publishes all ten packages to npm with provenance.",
    ].join("\n"),
  );
}

function check(tag: string | undefined): void {
  const version = sharedVersion();
  if (tag === undefined || tag === "") {
    console.log(`No tag supplied. All packages are at version ${version}.`);
    return;
  }
  if (tag.replace(/^v/, "") !== version) {
    throw new Error(
      `Tag ${tag} does not match the package version ${version}. Refusing to publish.`,
    );
  }
  console.log(`Tag ${tag} matches the package version ${version}.`);
}

function run(command: string, args: string[]): { status: number; stdout: string } {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8" });
  if (result.stdout) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }
  return { status: result.status ?? 1, stdout: result.stdout ?? "" };
}

function isPublished(name: string, version: string): boolean {
  const result = spawnSync("npm", ["view", `${name}@${version}`, "version"], {
    cwd: root,
    encoding: "utf8",
  });
  return result.status === 0 && result.stdout.trim() === version;
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

async function verifyPublished(version: string): Promise<void> {
  for (const packageName of packageNames) {
    const name = `@kamski-js/${packageName}`;
    let verified = false;
    for (let attempt = 0; attempt < 24 && !verified; attempt += 1) {
      const result = spawnSync("npm", ["view", name, "dist-tags.latest"], {
        cwd: root,
        encoding: "utf8",
      });
      verified = result.status === 0 && result.stdout.trim() === version;
      if (!verified) {
        await sleep(5000);
      }
    }
    if (!verified) {
      throw new Error(`${name}@${version} is not visible as latest on npm after publishing.`);
    }
    console.log(`${name}@${version} is published and tagged latest.`);
  }
}

async function publish(dryRun: boolean): Promise<void> {
  const version = sharedVersion();
  for (const packageName of packageNames) {
    const name = `@kamski-js/${packageName}`;
    if (isPublished(name, version)) {
      console.log(`${name}@${version} is already published; skipping.`);
      continue;
    }
    const args = [
      "--filter",
      name,
      "publish",
      "--access",
      "public",
      "--provenance",
      "--no-git-checks",
    ];
    if (dryRun) {
      args.push("--dry-run");
    }
    console.log(`${dryRun ? "Dry-running" : "Publishing"} ${name}@${version}.`);
    const result = run("pnpm", args);
    if (result.status !== 0) {
      throw new Error(`Publishing ${name}@${version} failed with exit code ${result.status}.`);
    }
  }
  if (!dryRun) {
    await verifyPublished(version);
  }
}

const [command, ...args] = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const positional = args.filter((arg) => arg !== "--dry-run");

try {
  if (command === "prepare") {
    prepare(positional[0], dryRun);
  } else if (command === "check") {
    check(positional[0]);
  } else if (command === "publish") {
    await publish(dryRun);
  } else {
    throw new Error("Usage: node scripts/release.ts <prepare|check|publish> [args] [--dry-run]");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

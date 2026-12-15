import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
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

function readVersion(packageName) {
  const manifest = JSON.parse(
    readFileSync(join(root, "packages", packageName, "package.json"), "utf8"),
  );
  return manifest.version;
}

const versions = packageNames.map((packageName) => ({
  name: `@kamski-js/${packageName}`,
  version: readVersion(packageName),
}));
const [first, ...rest] = versions;

if (rest.some((entry) => entry.version !== first.version)) {
  const detail = versions.map((entry) => `${entry.name} is ${entry.version}`).join(", ");
  console.error(
    `Package versions disagree: ${detail}. ` +
      "All ten packages must share one version to release.",
  );
  process.exit(1);
}

const tag = process.argv[2] ?? "";
if (tag === "") {
  console.log(`No tag supplied (manual run). All packages are at version ${first.version}.`);
} else {
  const expected = tag.replace(/^v/, "");
  if (expected !== first.version) {
    console.error(
      `Tag ${tag} does not match the package version ${first.version}. ` +
        "Refusing to publish.",
    );
    process.exit(1);
  }
  console.log(`Tag ${tag} matches the package version ${first.version}.`);
}

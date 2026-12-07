import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function readVersion(relativePath) {
  const manifest = JSON.parse(readFileSync(join(root, relativePath), "utf8"));
  return manifest.version;
}

const frontendVersion = readVersion("packages/frontend/package.json");
const backendVersion = readVersion("packages/backend/package.json");

if (frontendVersion !== backendVersion) {
  console.error(
    `Package versions disagree: @kamski-js/frontend is ${frontendVersion}, @kamski-js/backend is ${backendVersion}. ` +
      "Both packages must share one version to release.",
  );
  process.exit(1);
}

const tag = process.argv[2] ?? "";
if (tag === "") {
  console.log(
    `No tag supplied (manual run). Both packages are at version ${frontendVersion}.`,
  );
} else {
  const expected = tag.replace(/^v/, "");
  if (expected !== frontendVersion) {
    console.error(
      `Tag ${tag} does not match the package version ${frontendVersion}. ` +
        "Refusing to publish.",
    );
    process.exit(1);
  }
  console.log(`Tag ${tag} matches the package version ${frontendVersion}.`);
}

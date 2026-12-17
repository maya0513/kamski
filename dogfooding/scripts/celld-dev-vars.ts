import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { smokeEnv } from "./workerd-smoke.ts";

const appRoot = process.argv[2];
if (appRoot === undefined) {
  throw new Error("usage: celld-dev-vars.ts <app-root>");
}
const configSource = readFileSync(
  join(appRoot, ".kamski", "internal", "cloudflare", "wrangler.jsonc"),
  "utf8",
);
const config = JSON.parse(configSource.slice(configSource.indexOf("{"))) as {
  d1_databases?: { binding: string }[];
  kv_namespaces?: { binding: string }[];
};
writeFileSync(
  join(appRoot, ".kamski", "internal", "cloudflare", ".dev.vars"),
  `${Object.entries(smokeEnv)
    .map(([name, value]) => `${name}=${value}`)
    .join("\n")}\n`,
);
const kvBindings = (config.kv_namespaces ?? []).map((entry) => entry.binding);
const d1Bindings = (config.d1_databases ?? []).map((entry) => entry.binding);
console.log(`kv=${kvBindings.join(",") || "none"} d1=${d1Bindings.join(",") || "none"}`);

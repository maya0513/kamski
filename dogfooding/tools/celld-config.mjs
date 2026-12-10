import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const appRoot = process.argv[2];
if (appRoot === undefined) {
  throw new Error("usage: celld-config.mjs <app-root>");
}
const generated = readFileSync(
  join(appRoot, ".kamski", "cloudflare", "cloudflare.config.ts"),
  "utf8",
);
const compatibilityDate = /compatibilityDate: "([^"]+)"/.exec(generated)?.[1] ?? "2025-01-01";
const kvBindings = [...generated.matchAll(/^\t\t\t([A-Za-z_][A-Za-z0-9_]*): bindings\.kv\(\),$/gmu)].map(
  (match) => match[1],
);
const d1Bindings = [...generated.matchAll(/^\t\t\t([A-Za-z_][A-Za-z0-9_]*): bindings\.d1\(\),$/gmu)].map(
  (match) => match[1],
);
const config = {
  name: `kamski-dogfooding-${basename(appRoot)}`,
  main: ".kamski/cloudflare/worker.ts",
  compatibility_date: compatibilityDate,
  assets: {
    directory: "dist",
    binding: "ASSETS",
    html_handling: "none",
    run_worker_first: true,
  },
  kv_namespaces: kvBindings.map((binding) => ({
    binding,
    id: `${binding.toLowerCase().replaceAll("_", "-")}-local`,
  })),
  d1_databases: d1Bindings.map((binding) => ({
    binding,
    database_name: `${binding.toLowerCase().replaceAll("_", "-")}-local`,
    database_id: `${binding.toLowerCase().replaceAll("_", "-")}-local`,
  })),
};
writeFileSync(join(appRoot, "wrangler.celld.jsonc"), `${JSON.stringify(config, null, 2)}\n`);
console.log(`kv=${kvBindings.join(",") || "none"} d1=${d1Bindings.join(",") || "none"}`);

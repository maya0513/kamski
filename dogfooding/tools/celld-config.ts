import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { readGeneratedConfig, smokeEnv } from "./workerd-smoke.ts";

const appRoot = process.argv[2];
if (appRoot === undefined) {
  throw new Error("usage: celld-config.ts <app-root>");
}
const { compatibilityDate, d1Bindings, kvBindings } = readGeneratedConfig(appRoot);
const config = {
  name: `kamski-dogfooding-${basename(appRoot)}`,
  main: ".kamski/cloudflare/worker.ts",
  compatibility_date: compatibilityDate,
  vars: smokeEnv,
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

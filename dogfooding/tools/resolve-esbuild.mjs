import { createRequire } from "node:module";
import { join } from "node:path";

const appRoot = process.argv[2];
if (appRoot === undefined) {
  throw new Error("usage: resolve-esbuild.mjs <app-root>");
}
const fromApp = createRequire(join(appRoot, "package.json"));
const wranglerPackage = fromApp.resolve("wrangler/package.json");
const fromWrangler = createRequire(wranglerPackage);
console.log(fromWrangler.resolve("esbuild/bin/esbuild"));

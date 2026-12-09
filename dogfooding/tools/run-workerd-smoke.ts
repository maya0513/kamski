import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

interface RolldownBuild {
  write(options: { file: string; format: "esm" }): Promise<unknown>;
}

interface RolldownModule {
  rolldown(options: { input: string; logLevel: "warn" }): Promise<RolldownBuild>;
}

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workDir = process.argv[2];
const port = process.argv[3];
if (workDir === undefined || port === undefined) {
  throw new Error("usage: run-workerd-smoke.ts <work-dir> <port>");
}

function resolveFrom(anchorFile: string, specifier: string): string | undefined {
  try {
    return createRequire(anchorFile).resolve(specifier);
  } catch {
    return undefined;
  }
}

function packageJsonOf(anchorFile: string, name: string): string {
  const packageJson = resolveFrom(anchorFile, `${name}/package.json`);
  if (packageJson === undefined) {
    throw new Error(`cannot resolve the ${name} package`);
  }
  return packageJson;
}

const appPackage = join(appRoot, "package.json");
const wranglerPackage = packageJsonOf(appPackage, "wrangler");
let workerdPackage = resolveFrom(wranglerPackage, "workerd/package.json");
if (workerdPackage === undefined) {
  const miniflarePackage = packageJsonOf(wranglerPackage, "miniflare");
  workerdPackage = resolveFrom(miniflarePackage, "workerd/package.json");
}
if (workerdPackage === undefined) {
  throw new Error("cannot resolve the workerd package");
}
const workerdBin = join(dirname(workerdPackage), "bin", "workerd");

const vitePlusPackage = packageJsonOf(appPackage, "vite-plus");
const rolldownPackage = packageJsonOf(vitePlusPackage, "rolldown");
const rolldownEntry = createRequire(rolldownPackage).resolve("rolldown");
const rolldownModule = (await import(pathToFileURL(rolldownEntry).href)) as RolldownModule;

const bundle = await rolldownModule.rolldown({
  input: join(appRoot, ".kamski", "cloudflare", "worker.ts"),
  logLevel: "warn",
});
await bundle.write({ file: join(workDir, "worker-bundle.mjs"), format: "esm" });

const generatedConfig = readFileSync(
  join(appRoot, ".kamski", "cloudflare", "cloudflare.config.ts"),
  "utf8",
);
const compatibilityDate = /compatibilityDate: "([^"]+)"/.exec(generatedConfig)?.[1];
if (compatibilityDate === undefined) {
  throw new Error("the generated cloudflare.config.ts has no compatibilityDate");
}

const capnp = `using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  services = [
    ( name = "main",
      worker = (
        modules = [
          ( name = "worker", esModule = embed "worker-bundle.mjs" )
        ],
        compatibilityDate = "${compatibilityDate}",
        bindings = [
          ( name = "ASSETS", service = "assets" )
        ]
      )
    ),
    ( name = "assets",
      disk = ( path = "${join(appRoot, "dist")}", writable = false )
    )
  ],
  sockets = [
    ( name = "http", address = "127.0.0.1:${port}", http = (), service = "main" )
  ]
);
`;
writeFileSync(join(workDir, "config.capnp"), capnp);
console.log(workerdBin);

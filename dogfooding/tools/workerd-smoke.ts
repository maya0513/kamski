import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

interface RolldownBuild {
  write(options: { file: string; format: "esm" }): Promise<unknown>;
}

interface RolldownModule {
  rolldown(options: { input: string; logLevel: "warn" }): Promise<RolldownBuild>;
}

function resolveFrom(anchorFile: string, specifier: string): string | undefined {
  try {
    return createRequire(anchorFile).resolve(specifier);
  } catch {
    return undefined;
  }
}

export function packageJsonOf(anchorFile: string, name: string): string {
  const packageJson = resolveFrom(anchorFile, `${name}/package.json`);
  if (packageJson === undefined) {
    throw new Error(`cannot resolve the ${name} package`);
  }
  return packageJson;
}

export function resolveWorkerdBin(appRoot: string): string {
  const wranglerPackage = packageJsonOf(join(appRoot, "package.json"), "wrangler");
  const workerdPackage = packageJsonOf(wranglerPackage, "workerd");
  return join(dirname(workerdPackage), "bin", "workerd");
}

export function readCompatibilityDate(generatedConfig: string): string {
  const compatibilityDate = /compatibilityDate: "([^"]+)"/.exec(generatedConfig)?.[1];
  if (compatibilityDate === undefined) {
    throw new Error("the generated cloudflare.config.ts has no compatibilityDate");
  }
  return compatibilityDate;
}

export function renderWorkerdConfig(appRoot: string, port: string): string {
  const generatedConfig = readFileSync(
    join(appRoot, ".kamski", "cloudflare", "cloudflare.config.ts"),
    "utf8",
  );
  const compatibilityDate = readCompatibilityDate(generatedConfig);
  return `using Workerd = import "/workerd/workerd.capnp";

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
}

export async function prepareWorkerdSmoke(
  appRoot: string,
  workDir: string,
  port: string,
): Promise<string> {
  const vitePlusPackage = packageJsonOf(join(appRoot, "package.json"), "vite-plus");
  const rolldownPackage = packageJsonOf(vitePlusPackage, "rolldown");
  const rolldownEntry = createRequire(rolldownPackage).resolve("rolldown");
  const rolldownModule = (await import(pathToFileURL(rolldownEntry).href)) as RolldownModule;
  const bundle = await rolldownModule.rolldown({
    input: join(appRoot, ".kamski", "cloudflare", "worker.ts"),
    logLevel: "warn",
  });
  await bundle.write({ file: join(workDir, "worker-bundle.mjs"), format: "esm" });
  writeFileSync(join(workDir, "config.capnp"), renderWorkerdConfig(appRoot, port));
  return resolveWorkerdBin(appRoot);
}

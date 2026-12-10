import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

export function readKvBindings(generatedConfig: string): string[] {
  return [
    ...generatedConfig.matchAll(/^\t\t\t([A-Za-z_][A-Za-z0-9_]*): bindings\.kv\(\),$/gmu),
  ].map((match) => match[1] as string);
}

export function renderWorkerdConfig(appRoot: string, port: string, workDir: string): string {
  const generatedConfig = readFileSync(
    join(appRoot, ".kamski", "cloudflare", "cloudflare.config.ts"),
    "utf8",
  );
  const compatibilityDate = readCompatibilityDate(generatedConfig),
    kvBindings = readKvBindings(generatedConfig),
    bindingLines = kvBindings.map(
      (name) => `          ( name = "${name}", kvNamespace = "kv-${name.toLowerCase()}" )`,
    ),
    kvServices = kvBindings.map(
      (name) =>
        `    ( name = "kv-${name.toLowerCase()}", bucket = ( localDisk = "kv-disk", path = "${name.toLowerCase()}" ) )`,
    );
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
          ( name = "ASSETS", service = "assets" )${bindingLines.length === 0 ? "" : `,\n${bindingLines.join(",\n")}`}
        ]
      )
    ),
    ( name = "assets",
      worker = (
        modules = [
          ( name = "assets-proxy", esModule = embed "assets-proxy.mjs" )
        ],
        compatibilityDate = "${compatibilityDate}",
        bindings = [
          ( name = "DISK", service = "assets-disk" )
        ]
      )
    ),
    ( name = "assets-disk",
      disk = ( path = "${join(appRoot, "dist")}", writable = false )
    )${kvServices.length === 0 ? "" : `,\n${kvServices.join(",\n")},\n    ( name = "kv-disk", disk = ( path = "${join(workDir, "kv-data")}", writable = true ) )`}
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
  mkdirSync(join(workDir, "kv-data"), { recursive: true });
  writeFileSync(
    join(workDir, "assets-proxy.mjs"),
    [
      "export default {",
      "  async fetch(request, env) {",
      "    const response = await env.DISK.fetch(request);",
      "    const type = response.headers.get('content-type') ?? '';",
      "    if (type.includes('application/json')) {",
      "      const body = await response.text();",
      "      if (body.startsWith('[{') && body.includes('\"name\"')) {",
      "        return new Response('not found', { status: 404 });",
      "      }",
      "      return new Response(body, { status: response.status, headers: response.headers });",
      "    }",
      "    return response;",
      "  },",
      "};",
      "",
    ].join("\n"),
  );
  writeFileSync(join(workDir, "config.capnp"), renderWorkerdConfig(appRoot, port, workDir));
  return resolveWorkerdBin(appRoot);
}

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

interface RolldownBuild {
  write(options: { file: string; format: "esm" }): Promise<unknown>;
}

interface RolldownModule {
  rolldown(options: {
    input: string;
    logLevel: "warn";
    plugins: {
      name: string;
      resolveId(source: string): { external: true; id: string } | null;
    }[];
  }): Promise<RolldownBuild>;
}

export function ogWasmPath(appRoot: string): string {
  return join(appRoot, ".kamski", "internal", "cloudflare", "og-resvg.wasm");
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

export function readD1Bindings(generatedConfig: string): string[] {
  return [
    ...generatedConfig.matchAll(/^\t\t\t([A-Za-z_][A-Za-z0-9_]*): bindings\.d1\(\),$/gmu),
  ].map((match) => match[1] as string);
}

export function readR2Bindings(generatedConfig: string): string[] {
  return [
    ...generatedConfig.matchAll(/^\t\t\t([A-Za-z_][A-Za-z0-9_]*): bindings\.r2\(\),$/gmu),
  ].map((match) => match[1] as string);
}

export interface QueueBinding {
  name: string;
  queue: string;
}

export function readQueueBindings(generatedConfig: string): QueueBinding[] {
  return [
    ...generatedConfig.matchAll(
      /^\t\t\t([A-Za-z_][A-Za-z0-9_]*): bindings\.queue\(\{ name: "([^"]+)" \}\),$/gmu,
    ),
  ].map((match) => ({ name: match[1] as string, queue: match[2] as string }));
}

export interface GeneratedCloudflareConfig {
  compatibilityDate: string;
  d1Bindings: string[];
  kvBindings: string[];
  queueBindings: QueueBinding[];
  r2Bindings: string[];
}

export function readGeneratedConfig(appRoot: string): GeneratedCloudflareConfig {
  const generatedConfig = readFileSync(
    join(appRoot, ".kamski", "internal", "cloudflare", "cloudflare.config.ts"),
    "utf8",
  );
  return {
    compatibilityDate: readCompatibilityDate(generatedConfig),
    d1Bindings: readD1Bindings(generatedConfig),
    kvBindings: readKvBindings(generatedConfig),
    queueBindings: readQueueBindings(generatedConfig),
    r2Bindings: readR2Bindings(generatedConfig),
  };
}

export const smokeEnv: Record<string, string> = {
  DEMO_ADMIN_PASSWORD: "smoke-admin-password",
  DEMO_EDITOR_PASSWORD: "smoke-editor-password",
  DEMO_LIBRARIAN_PASSWORD: "smoke-librarian-password",
  DEMO_MEMBER_PASSWORD: "smoke-member-password",
  ORIGIN: "http://127.0.0.1",
  SESSION_SECRET: "smoke-development-session-secret-0123456789",
};

export function renderWorkerdConfig(appRoot: string, port: string, workDir: string): string {
  const { compatibilityDate, d1Bindings, kvBindings, queueBindings, r2Bindings } =
      readGeneratedConfig(appRoot),
    bindingLines = [
      ...Object.entries(smokeEnv).map(
        ([name, value]) => `          ( name = "${name}", text = "${value}" )`,
      ),
      ...kvBindings.map(
        (name) => `          ( name = "${name}", kvNamespace = "kv-${name.toLowerCase()}" )`,
      ),
      ...d1Bindings.map(
        (name) =>
          `          ( name = "${name}", wrapped = ( moduleName = "cloudflare-internal:d1-api", innerBindings = [ ( name = "fetcher", service = ( name = "d1", props = ( json = "{\\"database\\": \\"${name.toLowerCase()}\\"}" ) ) ) ] ) )`,
      ),
      ...r2Bindings.map(
        (name) =>
          `          ( name = "${name}", r2Bucket = ( name = "r2", props = ( json = "{\\"bucket\\": \\"${name.toLowerCase()}\\"}" ) ) )`,
      ),
      ...queueBindings.map(
        ({ name, queue }) =>
          `          ( name = "${name}", queue = ( name = "queues", props = ( json = "{\\"queue\\": \\"${queue}\\"}" ) ) )`,
      ),
    ],
    kvServices = kvBindings.map(
      (name) =>
        `    ( name = "kv-${name.toLowerCase()}", bucket = ( localDisk = "kv-disk", path = "${name.toLowerCase()}" ) )`,
    ),
    d1Services =
      d1Bindings.length === 0
        ? []
        : [
            `    ( name = "d1",
      worker = (
        modules = [ ( name = "d1", bundled = "/workerd/d1.js" ) ],
        compatibilityDate = "${compatibilityDate}",
        bindings = [ ( name = "DATABASE", durableObjectNamespace = "D1Database" ) ],
        durableObjectNamespaces = [ ( className = "D1Database", uniqueKey = "kamski-d1", enableSql = true ) ],
        durableObjectStorage = ( localDisk = "d1-disk" )
      )
    )`,
            `    ( name = "d1-disk", disk = ( path = "${join(workDir, "d1-data")}", writable = true ) )`,
          ],
    r2Services =
      r2Bindings.length === 0
        ? []
        : [
            `    ( name = "r2",
      worker = (
        modules = [ ( name = "r2", bundled = "/workerd/r2.js" ) ],
        compatibilityDate = "${compatibilityDate}",
        bindings = [ ( name = "BLOBS", service = "r2-blobs" ) ]
      )
    )`,
            `    ( name = "r2-blobs", bucket = ( localDisk = "r2-disk", path = "blobs" ) )`,
            `    ( name = "r2-disk", disk = ( path = "${join(workDir, "r2-data")}", writable = true ) )`,
          ],
    queueServices =
      queueBindings.length === 0
        ? []
        : [
            `    ( name = "queues",
      worker = (
        modules = [ ( name = "queues", bundled = "/workerd/queues.js" ) ],
        compatibilityDate = "${compatibilityDate}",
        compatibilityFlags = [ "service_binding_extra_handlers" ],
        bindings = [
          ( name = "SHARD", durableObjectNamespace = "QueueShard" ),
          ( name = "CONSUMERS", json = ${JSON.stringify(
            JSON.stringify(
              Object.fromEntries(queueBindings.map(({ queue }) => [queue, { consumer: "main" }])),
            ),
          )} ),
          ( name = "main", service = "main" )
        ],
        durableObjectNamespaces = [ ( className = "QueueShard", uniqueKey = "kamski-queues", enableSql = true ) ],
        durableObjectStorage = ( localDisk = "queues-disk" )
      )
    )`,
            `    ( name = "queues-disk", disk = ( path = "${join(workDir, "queues-data")}", writable = true ) )`,
          ],
    extraServices = [
      ...kvServices,
      ...r2Services,
      ...queueServices,
      ...(kvServices.length === 0
        ? []
        : [
            `    ( name = "kv-disk", disk = ( path = "${join(workDir, "kv-data")}", writable = true ) )`,
          ]),
      ...d1Services,
    ];
  return `using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  services = [
    ( name = "main",
      worker = (
        modules = [
          ( name = "worker", esModule = embed "worker-bundle.mjs" )${existsSync(ogWasmPath(appRoot)) ? ',\n          ( name = "og-resvg.wasm", wasm = embed "og-resvg.wasm" )' : ""}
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
    )${extraServices.length === 0 ? "" : `,\n${extraServices.join(",\n")}`}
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
    input: join(appRoot, ".kamski", "internal", "cloudflare", "worker.ts"),
    logLevel: "warn",
    plugins: [
      {
        name: "kamski-og-wasm",
        resolveId: (source) =>
          source.endsWith(".wasm") ? { external: true, id: "og-resvg.wasm" } : null,
      },
    ],
  });
  if (existsSync(ogWasmPath(appRoot))) {
    copyFileSync(ogWasmPath(appRoot), join(workDir, "og-resvg.wasm"));
  }
  await bundle.write({ file: join(workDir, "worker-bundle.mjs"), format: "esm" });
  mkdirSync(join(workDir, "kv-data"), { recursive: true });
  mkdirSync(join(workDir, "d1-data"), { recursive: true });
  mkdirSync(join(workDir, "r2-data"), { recursive: true });
  mkdirSync(join(workDir, "queues-data"), { recursive: true });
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
      "    if (new URL(request.url).pathname.endsWith('.png')) {",
      "      const headers = new Headers(response.headers);",
      "      headers.set('content-type', 'image/png');",
      "      return new Response(response.body, { status: response.status, headers });",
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

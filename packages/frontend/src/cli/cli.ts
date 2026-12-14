import { resolve } from "node:path";

const USAGE =
  "usage: kamski <build|dev|start> [root] [--port <port>] | kamski check [root] | kamski new <name>";

interface ParsedArgs {
  port?: number;
  root?: string;
}

function parsePort(value: string): number | null {
  if (!/^\d+$/u.test(value)) {
    return null;
  }
  const port = Number(value);
  return port <= 65_535 ? port : null;
}

function applyPort(parsed: ParsedArgs, value: string): string | null {
  if (parsed.port !== undefined) {
    return "duplicate option: --port";
  }
  const port = parsePort(value);
  if (port === null) {
    return `invalid port: ${value} (use an integer from 0 to 65535)`;
  }
  parsed.port = port;
  return null;
}

function parseArgs(args: string[], allowPort: boolean): ParsedArgs | string {
  const parsed: ParsedArgs = {};
  let pendingPort = false;
  for (const arg of args) {
    if (pendingPort) {
      pendingPort = false;
      const error = applyPort(parsed, arg);
      if (error !== null) {
        return error;
      }
    } else if (allowPort && arg === "--port") {
      pendingPort = true;
    } else if (allowPort && arg.startsWith("--port=")) {
      const error = applyPort(parsed, arg.slice("--port=".length));
      if (error !== null) {
        return error;
      }
    } else if (arg.startsWith("-")) {
      return `unknown option: ${arg}`;
    } else if (parsed.root === undefined) {
      parsed.root = arg;
    } else {
      return `unexpected argument: ${arg}`;
    }
  }
  if (pendingPort) {
    return "invalid port:  (use an integer from 0 to 65535)";
  }
  return parsed;
}

async function run(argv: string[]): Promise<number> {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const [command, ...args] = argv;
  if (command === "new") {
    const [name, extra] = args;
    if (name === undefined) {
      console.error(`kamski new requires a project name\n${USAGE}`);
      return 1;
    }
    if (extra !== undefined) {
      console.error(`unexpected argument: ${extra}\n${USAGE}`);
      return 1;
    }
    const { scaffoldProject } = await import("./scaffold.ts");
    const files = await scaffoldProject(name, resolve("."));
    for (const file of files) {
      console.log(`created ${name}/${file}`);
    }
    console.log(`done: cd ${name} && pnpm install && pnpm dev`);
    return 0;
  }
  if (command !== "build" && command !== "dev" && command !== "start") {
    console.error(`unknown command: ${command}\n${USAGE}`);
    return 1;
  }
  const parsed = parseArgs(args, command !== "build");
  if (typeof parsed === "string") {
    console.error(`${parsed}\n${USAGE}`);
    return 1;
  }
  const root = resolve(parsed.root ?? "."),
    options = parsed.port === undefined ? undefined : { port: parsed.port };
  if (command === "dev") {
    const { startDevServer } = await import("../dev/dev.ts");
    const server = await startDevServer(root, options);
    console.log(`dev server: http://localhost:${server.port}/`);
    return 0;
  }
  if (command === "start") {
    const { startServer } = await import("../server/node.ts");
    const server = await startServer(root, options);
    console.log(`server: http://localhost:${server.port}/`);
    return 0;
  }
  return runBuild(root);
}

async function runNew(args: string[]): Promise<number> {
  const [name, extra] = args;
  if (name === undefined) {
    console.error(`kamski new requires a project name\n${USAGE}`);
    return 1;
  }
  if (extra !== undefined) {
    console.error(`unexpected argument: ${extra}\n${USAGE}`);
    return 1;
  }
  const { scaffoldProject } = await import("./scaffold.ts");
  const files = await scaffoldProject(name, resolve("."));
  for (const file of files) {
    console.log(`created ${name}/${file}`);
  }
  console.log(`done: cd ${name} && pnpm install && pnpm dev`);
  return 0;
}

async function runCheck(root: string): Promise<number> {
  const { checkAppClient } = await import("../build/check-client.ts");
  const result = await checkAppClient(root);
  if (result.fresh) {
    console.log(result.message);
    return 0;
  }
  console.error(result.message);
  return 1;
}

async function runBuild(root: string): Promise<number> {
  const { buildApp } = await import("../build/build.ts");
  const result = await buildApp(root);
  for (const file of result.written) {
    console.log(`built ${file}`);
  }
  for (const endpoint of result.endpoints) {
    console.log(`endpoint ${endpoint.method} ${endpoint.path} (${endpoint.file})`);
  }
  for (const pattern of result.skipped) {
    console.log(`skipped (mode = "ssr"): ${pattern}`);
  }
  for (const note of result.notes) {
    console.log(note);
  }
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  try {
    return await run(argv);
  } catch (error) {
    console.error(`kamski: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

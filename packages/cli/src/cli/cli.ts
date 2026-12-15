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
    return 'duplicate option "--port": pass --port once';
  }
  const port = parsePort(value);
  if (port === null) {
    return `invalid port ${JSON.stringify(value)}: use an integer from 0 to 65535`;
  }
  parsed.port = port;
  return null;
}

function parseArgs(command: string, args: string[]): ParsedArgs | string {
  const allowPort = command === "dev" || command === "start";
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
      return allowPort
        ? `unknown option ${JSON.stringify(arg)} for kamski ${command}: the only known option is --port`
        : `unknown option ${JSON.stringify(arg)} for kamski ${command}: kamski ${command} takes no options`;
    } else if (parsed.root === undefined) {
      parsed.root = arg;
    } else {
      return `unexpected argument ${JSON.stringify(arg)} for kamski ${command}: kamski ${command} takes at most one root argument`;
    }
  }
  if (pendingPort) {
    return "--port requires a value: use an integer from 0 to 65535";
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
    return runNew(args);
  }
  if (command !== "build" && command !== "check" && command !== "dev" && command !== "start") {
    console.error(
      `kamski: unknown command ${JSON.stringify(command)}: known commands are build, check, dev, start, new\n${USAGE}`,
    );
    return 1;
  }
  const parsed = parseArgs(command, args);
  if (typeof parsed === "string") {
    console.error(`kamski: ${parsed}\n${USAGE}`);
    return 1;
  }
  const root = resolve(parsed.root ?? "."),
    options = parsed.port === undefined ? undefined : { port: parsed.port };
  if (command === "check") {
    return runCheck(root);
  }
  if (command === "dev") {
    const { startDevServer } = await import("../dev/dev.ts");
    const server = await startDevServer(root, options);
    console.log(`dev server: http://localhost:${server.port}/`);
    return 0;
  }
  if (command === "start") {
    const { startServer } = await import("@kamski-js/frontend/node");
    const server = await startServer(root, options);
    console.log(`server: http://localhost:${server.port}/`);
    return 0;
  }
  return runBuild(root);
}

async function runNew(args: string[]): Promise<number> {
  const [name, extra] = args;
  if (name === undefined) {
    console.error(`kamski: new requires a project name such as "my-app"\n${USAGE}`);
    return 1;
  }
  if (extra !== undefined) {
    console.error(
      `kamski: unexpected argument ${JSON.stringify(extra)} for kamski new: kamski new takes one project name\n${USAGE}`,
    );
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
  console.error(`kamski: ${result.message}`);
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
    console.log(`skipped (rendered at request time): ${pattern}`);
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
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      message.startsWith("kamski ") || message.startsWith("kamski:")
        ? message
        : `kamski: ${message}`,
    );
    return 1;
  }
}

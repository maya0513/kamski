import { existsSync } from "node:fs";
import { errorMessage } from "@kamski-js/core/internal";
import { join, resolve } from "node:path";

const USAGE =
  "usage: kamski build [root] [--verbose | --json] | kamski <dev|start> [root] [--port <port>] | kamski check [root] | kamski analyze [root] [--json] [--budget <gzip-bytes>] | kamski new <name>";

interface ParsedArgs {
  budget?: number;
  json?: boolean;
  port?: number;
  root?: string;
  verbose?: boolean;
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

function applyBudget(parsed: ParsedArgs, value: string): string | null {
  if (parsed.budget !== undefined) {
    return 'duplicate option "--budget": pass --budget once';
  }
  if (!/^\d+$/u.test(value) || Number(value) === 0) {
    return `invalid budget ${JSON.stringify(value)}: use a positive integer number of gzip bytes`;
  }
  parsed.budget = Number(value);
  return null;
}

type OptionOutcome =
  | { kind: "handled" }
  | { kind: "pending"; option: "budget" | "port" }
  | { kind: "error"; message: string };

function applyOption(command: string, parsed: ParsedArgs, arg: string): OptionOutcome | null {
  const allowPort = command === "dev" || command === "start";
  const allowAnalyze = command === "analyze";
  const allowBuild = command === "build";
  if (allowBuild && arg === "--verbose") {
    parsed.verbose = true;
    return { kind: "handled" };
  }
  if ((allowAnalyze || allowBuild) && arg === "--json") {
    parsed.json = true;
    return { kind: "handled" };
  }
  if (allowAnalyze && arg === "--budget") {
    return { kind: "pending", option: "budget" };
  }
  if (allowAnalyze && arg.startsWith("--budget=")) {
    const error = applyBudget(parsed, arg.slice("--budget=".length));
    return error === null ? { kind: "handled" } : { kind: "error", message: error };
  }
  if (allowPort && arg === "--port") {
    return { kind: "pending", option: "port" };
  }
  if (allowPort && arg.startsWith("--port=")) {
    const error = applyPort(parsed, arg.slice("--port=".length));
    return error === null ? { kind: "handled" } : { kind: "error", message: error };
  }
  if (!arg.startsWith("-")) {
    return null;
  }
  return { kind: "error", message: unknownOptionMessage(command, arg) };
}

function unknownOptionMessage(command: string, arg: string): string {
  const prefix = `unknown option ${JSON.stringify(arg)} for kamski ${command}`;
  if (command === "dev" || command === "start") {
    return `${prefix}: the only known option is --port`;
  }
  if (command === "analyze") {
    return `${prefix}: known options are --json and --budget`;
  }
  if (command === "build") {
    return `${prefix}: known options are --verbose and --json`;
  }
  return `${prefix}: kamski ${command} takes no options`;
}

function parseArgs(command: string, args: string[]): ParsedArgs | string {
  const parsed: ParsedArgs = {};
  let pending: "budget" | "port" | null = null;
  for (const arg of args) {
    let consumed = false;
    if (pending !== null) {
      const error = pending === "port" ? applyPort(parsed, arg) : applyBudget(parsed, arg);
      pending = null;
      consumed = true;
      if (error !== null) {
        return error;
      }
    }
    const outcome = consumed ? { kind: "handled" as const } : applyOption(command, parsed, arg);
    if (outcome?.kind === "pending") {
      pending = outcome.option;
    } else if (outcome?.kind === "error") {
      return outcome.message;
    } else if (outcome === null) {
      if (parsed.root !== undefined) {
        return `unexpected argument ${JSON.stringify(arg)} for kamski ${command}: kamski ${command} takes at most one root argument`;
      }
      parsed.root = arg;
    }
  }
  if (pending === "port") {
    return "--port requires a value: use an integer from 0 to 65535";
  }
  if (pending === "budget") {
    return "--budget requires a value: use a positive integer number of gzip bytes";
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
  if (
    command !== "build" &&
    command !== "check" &&
    command !== "dev" &&
    command !== "start" &&
    command !== "analyze"
  ) {
    console.error(
      `kamski: unknown command ${JSON.stringify(command)}: known commands are build, check, dev, start, analyze, new\n${USAGE}`,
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
  if (command === "analyze") {
    return runAnalyze(root, parsed);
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
  return runBuild(root, parsed);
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

async function runAnalyze(root: string, parsed: ParsedArgs): Promise<number> {
  const [
    { loadAppConfig },
    { analyzeBundle, analyzeServerBundles, formatBundleReport, formatServerBundleReport },
  ] = await Promise.all([import("../build/prepare-build.ts"), import("../build/bundle-report.ts")]);
  const config = await loadAppConfig(root);
  const outDir = join(root, config.outDir);
  if (!existsSync(outDir)) {
    throw new Error(
      `no build output at ${config.outDir}: run kamski build first, then kamski analyze`,
    );
  }
  const report = await analyzeBundle(join(outDir, "assets")),
    server = await analyzeServerBundles(root);
  if (parsed.json === true) {
    console.log(JSON.stringify({ ...report, ...server }, null, 2));
  } else {
    for (const line of [...formatBundleReport(report), ...formatServerBundleReport(server)]) {
      console.log(line);
    }
  }
  if (parsed.budget !== undefined && report.totalGzipBytes > parsed.budget) {
    console.error(
      `kamski: bundle gzip total ${report.totalGzipBytes} bytes exceeds the budget of ${parsed.budget} bytes`,
    );
    return 1;
  }
  return 0;
}

async function runBuild(root: string, parsed: ParsedArgs): Promise<number> {
  if (parsed.verbose === true && parsed.json === true) {
    console.error(
      `kamski: --verbose and --json cannot be combined for kamski build: the --json report already contains every file, endpoint, skipped route and note\n${USAGE}`,
    );
    return 1;
  }
  const { buildApp } = await import("../build/build.ts");
  const result = await buildApp(root);
  const { collectBuildReport, formatBuildReport } = await import("../build/build-report.ts");
  const report = await collectBuildReport(root, result);
  if (parsed.json === true) {
    console.log(JSON.stringify(report, null, 2));
    return 0;
  }
  for (const line of formatBuildReport(report, parsed.verbose === true)) {
    console.log(line);
  }
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  try {
    return await run(argv);
  } catch (error) {
    const message = errorMessage(error);
    console.error(
      message.startsWith("kamski ") || message.startsWith("kamski:")
        ? message
        : `kamski: ${message}`,
    );
    return 1;
  }
}

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { startServer } from "@kamski-js/frontend/node";
import { buildApp } from "../build/build.ts";
import { collectBuildReport, formatBuildReport } from "../build/build-report.ts";
import {
  analyzeBundle,
  analyzeServerBundles,
  formatBundleReport,
  formatServerBundleReport,
} from "../build/bundle-report.ts";
import { checkAppClient } from "../build/check-client.ts";
import { loadAppConfig } from "../build/prepare-build.ts";
import { errorMessage } from "../build/shared.ts";
import { startDevServer } from "../dev/dev.ts";
import { scaffoldProject } from "./scaffold.ts";

const USAGE =
  "usage: kamski build [root] [--verbose | --json] | kamski <dev|start> [root] [--port <port>] | kamski check [root] | kamski analyze [root] [--json] [--budget <gzip-bytes>] | kamski new <name>";

interface Parsed {
  budget: number | undefined;
  json: boolean;
  port: number | undefined;
  positional: string[];
  verbose: boolean;
}

function parseArgs(command: string, args: readonly string[]): Parsed {
  const parsed: Parsed = {
    budget: undefined,
    json: false,
    port: undefined,
    positional: [],
    verbose: false,
  };
  const known: Record<string, string> = {
    analyze: "known options are --json and --budget",
    build: "known options are --verbose and --json",
    check: "kamski check takes no options",
    dev: "known options are --port",
    new: "kamski new takes no options",
    start: "known options are --port",
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] as string;
    if (!arg.startsWith("--")) {
      parsed.positional.push(arg);
      continue;
    }
    const [name, inline] = arg.split("=", 2) as [string, string | undefined];
    const value = (): string => {
      if (inline !== undefined) {
        return inline;
      }
      const next = args[index + 1];
      if (next === undefined) {
        throw new Error(`${name} requires a value`);
      }
      index += 1;
      return next;
    };
    if (command === "build" && name === "--verbose" && inline === undefined) {
      parsed.verbose = true;
    } else if (
      (command === "build" || command === "analyze") &&
      name === "--json" &&
      inline === undefined
    ) {
      parsed.json = true;
    } else if ((command === "dev" || command === "start") && name === "--port") {
      if (parsed.port !== undefined) {
        throw new Error('duplicate option "--port": pass --port once');
      }
      const raw = value();
      const port = Number(raw);
      if (!/^\d+$/u.test(raw) || port > 65_535) {
        throw new Error(`invalid port ${JSON.stringify(raw)}: pass an integer from 0 to 65535`);
      }
      parsed.port = port;
    } else if (command === "analyze" && name === "--budget") {
      if (parsed.budget !== undefined) {
        throw new Error('duplicate option "--budget": pass --budget once');
      }
      const raw = value();
      const budget = Number(raw);
      if (!/^\d+$/u.test(raw) || budget <= 0) {
        throw new Error(`invalid budget ${JSON.stringify(raw)}: pass a positive gzip byte count`);
      }
      parsed.budget = budget;
    } else {
      throw new Error(`unknown option "${name}" for kamski ${command}: ${known[command]}`);
    }
  }
  return parsed;
}

function rootOf(command: string, parsed: Parsed): string {
  if (parsed.positional.length > 1) {
    throw new Error(
      `unexpected argument ${JSON.stringify(parsed.positional[1])} for kamski ${command}`,
    );
  }
  return resolve(parsed.positional[0] ?? process.cwd());
}

async function run(command: string, args: readonly string[]): Promise<void> {
  const parsed = parseArgs(command, args);
  if (command === "new") {
    if (parsed.positional.length === 0) {
      throw new Error("new requires a project name: kamski new <name>");
    }
    if (parsed.positional.length > 1) {
      throw new Error(`unexpected argument ${JSON.stringify(parsed.positional[1])} for kamski new`);
    }
    const name = parsed.positional[0] as string;
    const written = await scaffoldProject(name, process.cwd());
    for (const file of written) {
      console.log(`created ${name}/${file.split("\\").join("/")}`);
    }
    console.log(`done: cd ${name} && pnpm install && pnpm dev`);
    return;
  }
  const root = rootOf(command, parsed);
  if (command === "dev") {
    const server = await startDevServer(
      root,
      parsed.port === undefined ? {} : { port: parsed.port },
    );
    console.log(`dev server: http://localhost:${server.port}/`);
    return;
  }
  if (command === "start") {
    const server = await startServer(root, parsed.port === undefined ? {} : { port: parsed.port });
    console.log(`server: http://localhost:${server.port}/`);
    return;
  }
  if (command === "check") {
    const result = await checkAppClient(root);
    if (!result.fresh) {
      throw new Error(result.message);
    }
    console.log(result.message);
    return;
  }
  if (command === "build") {
    if (parsed.verbose && parsed.json) {
      throw new Error("--verbose and --json cannot be combined");
    }
    const result = await buildApp(root);
    const report = await collectBuildReport(root, result);
    if (parsed.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      for (const line of formatBuildReport(report, parsed.verbose)) {
        console.log(line);
      }
    }
    return;
  }
  if (command === "analyze") {
    const config = await loadAppConfig(root).catch(() => null);
    const outDir = join(root, config?.outDir ?? "dist");
    if (!existsSync(outDir) && !existsSync(join(root, ".kamski", "internal", "server"))) {
      throw new Error("no build output found: run kamski build first");
    }
    const bundle = await analyzeBundle(join(outDir, "assets"));
    const server = await analyzeServerBundles(root);
    if (parsed.json) {
      console.log(
        JSON.stringify(
          {
            bundle,
            content: server.content,
            contentRuntime: server.contentRuntime,
            server: server.server,
            totalGzipBytes: bundle.totalGzipBytes,
            workers: server.workers,
          },
          null,
          2,
        ),
      );
    } else {
      for (const line of formatBundleReport(bundle)) {
        console.log(line);
      }
      for (const line of formatServerBundleReport(server)) {
        console.log(line);
      }
    }
    if (parsed.budget !== undefined && bundle.totalGzipBytes > parsed.budget) {
      throw new Error(
        `client bundle gzip size ${bundle.totalGzipBytes} bytes exceeds the budget of ${parsed.budget} bytes`,
      );
    }
    return;
  }
  throw new Error(`unknown command ${JSON.stringify(command)}: ${USAGE}`);
}

export async function main(args: readonly string[]): Promise<number> {
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const [command, ...rest] = args as [string, ...string[]];
  try {
    await run(command, rest);
    return 0;
  } catch (error) {
    const message = errorMessage(error);
    console.error(message.startsWith("kamski config:") ? message : `kamski: ${message}`);
    return 1;
  }
}

import { spawn, type ChildProcess } from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";

export const rootDir = join(import.meta.dirname, "..", "..");

export const cliEntry = join(rootDir, "packages", "cli", "dist", "cli", "cli-entry.js");

export function measurementHeader(tool: string): string {
  const commit = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: rootDir,
    encoding: "utf8",
  }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain"], {
    cwd: rootDir,
    encoding: "utf8",
  }).trim();
  const cpu = cpus()[0]?.model ?? "unknown cpu";
  return [
    `tool: ${tool}`,
    `commit: ${commit}${dirty === "" ? "" : " (working tree dirty)"}`,
    `date: ${new Date().toISOString()}`,
    `node: ${process.version}`,
    `cpu: ${cpu} (${cpus().length} threads)`,
  ].join("\n");
}

export function median(values: readonly number[]): number {
  const sorted = [...values].toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

export function sampleSummary(values: readonly number[]): string {
  return `median ${round(median(values), 1)} ms, samples ${values.map((v) => round(v, 1)).join(", ")}`;
}

export function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitForOk(url: string, timeoutMs: number): Promise<number> {
  const started = performance.now();
  for (;;) {
    try {
      const response = await fetch(url);
      await response.text();
      if (response.ok) {
        return performance.now() - started;
      }
    } catch {}
    if (performance.now() - started > timeoutMs) {
      throw new Error(`timed out waiting for ${url}`);
    }
    await sleep(10);
  }
}

export interface RunningApp {
  child: ChildProcess;
  origin: string;
  stop(): Promise<void>;
}

export function startApp(app: string, command: "dev" | "start", port: number): RunningApp {
  const child = spawn(process.execPath, [cliEntry, command, "--port", String(port)], {
    cwd: join(rootDir, "dogfooding", app),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.on("exit", (code) => {
    if (code !== null && code !== 0) {
      console.error(`kamski ${command} for ${app} exited with ${code}:\n${output}`);
    }
  });
  return {
    child,
    origin: `http://127.0.0.1:${port}`,
    async stop(): Promise<void> {
      if (child.exitCode !== null) {
        return;
      }
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill("SIGTERM");
      await Promise.race([exited, sleep(5_000).then(() => child.kill("SIGKILL"))]);
      await exited;
    },
  };
}

export function assertBuilt(app: string): void {
  const manifest = join(rootDir, "dogfooding", app, ".kamski", "internal", "build-manifest.json");
  if (!existsSync(manifest)) {
    throw new Error(
      `${app} has no usable build output; run kamski build in dogfooding/${app} first ` +
        `(a dev-server run replaces the build state, so rebuild after the HMR measurement)`,
    );
  }
}

export async function waitForApp(app: RunningApp, url: string, timeoutMs: number): Promise<void> {
  const exited = new Promise<never>((_resolve, reject) => {
    app.child.once("exit", (code) =>
      reject(new Error(`server exited with ${code} before ${url} answered`)),
    );
  });
  await Promise.race([waitForOk(url, timeoutMs), exited]);
}

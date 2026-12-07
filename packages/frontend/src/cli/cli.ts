import { resolve } from "node:path";
import { scaffoldProject } from "./scaffold.ts";

export const USAGE = "usage: kamski <build|dev|start> [root] | kamski new <name>";

export async function main(argv: string[]): Promise<number> {
  const [command, root] = argv;
  if (command === undefined || command === "--help" || command === "-h") {
    console.log(USAGE);
    return 0;
  }
  if (command === "new") {
    if (root === undefined) {
      console.error(`kamski new requires a project name\n${USAGE}`);
      return 1;
    }
    const files = await scaffoldProject(root, resolve("."));
    for (const file of files) {
      console.log(`created ${root}/${file}`);
    }
    console.log(`done: cd ${root} && pnpm install && pnpm dev`);
    return 0;
  }
  if (command === "dev") {
    const { startDevServer } = await import("../dev/dev.ts");
    const server = await startDevServer(resolve(root ?? "."));
    console.log(`dev server: http://localhost:${server.port}/`);
    return 0;
  }
  if (command === "start") {
    const { startServer } = await import("../server/server.ts");
    const server = await startServer(resolve(root ?? "."));
    console.log(`server: http://localhost:${server.port}/`);
    return 0;
  }
  if (command !== "build") {
    console.error(`unknown command: ${command}\n${USAGE}`);
    return 1;
  }
  const { buildApp } = await import("../build/build.ts");
  const result = await buildApp(resolve(root ?? "."));
  for (const file of result.written) {
    console.log(`built ${file}`);
  }
  for (const endpoint of result.endpoints) {
    console.log(`endpoint ${endpoint.method} ${endpoint.path} (${endpoint.file})`);
  }
  for (const pattern of result.skipped) {
    console.log(`skipped (prerender = false): ${pattern}`);
  }
  for (const note of result.notes) {
    console.log(note);
  }
  return 0;
}

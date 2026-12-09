import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareWorkerdSmoke } from "./workerd-smoke.ts";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workDir = process.argv[2];
const port = process.argv[3];
if (workDir === undefined || port === undefined) {
  throw new Error("usage: run-workerd-smoke.ts <work-dir> <port>");
}
console.log(await prepareWorkerdSmoke(appRoot, workDir, port));

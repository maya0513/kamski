import { resolve } from "node:path";
import { prepareWorkerdSmoke } from "./workerd-smoke.ts";

const appRoot = process.argv[2];
const workDir = process.argv[3];
const port = process.argv[4];
if (appRoot === undefined || workDir === undefined || port === undefined) {
  throw new Error("usage: run-workerd-smoke.ts <app-root> <work-dir> <port>");
}
console.log(await prepareWorkerdSmoke(resolve(appRoot), workDir, port));

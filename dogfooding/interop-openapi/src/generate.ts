import { writeFileSync } from "node:fs";
import { openApiDocument } from "./routes.ts";

export function writeOpenApi(path: string): void {
  writeFileSync(path, `${JSON.stringify(openApiDocument(), null, 2)}\n`);
}

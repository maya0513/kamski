import { writeFileSync } from "node:fs";
import { generateOpenApi } from "@kamski-js/backend";
import { routes } from "./routes.generated.ts";

export function openApiDocument(): Record<string, unknown> {
  return generateOpenApi(routes, { title: "Reading List API", version: "0.1.0" });
}

export function writeOpenApi(path: string): void {
  writeFileSync(path, `${JSON.stringify(openApiDocument(), null, 2)}\n`);
}

import { join } from "node:path";
import { writeOpenApi } from "./generate.ts";

writeOpenApi(join(import.meta.dirname, "..", "openapi.json"));
console.log("wrote openapi.json");

import { bench, group, run } from "mitata";
import {
  assertClientImport,
  assertClientModule,
  type ClientBoundaryOptions,
} from "./build/client-boundary.ts";

const options: ClientBoundaryOptions = {
  contentFile: "/app/kamski.content.ts",
  markdownFile: "kamski.markdown.ts",
  endpointsAbsDir: "/app/endpoints",
  root: "/app",
  serverAbsDir: "/app/server",
  serverFile: "/app/kamski.server.ts",
};
const importer = "/app/routes/index.tsx";
const moduleCode = Array.from(
  { length: 200 },
  (_, i) => `export const value${i} = ${i} + ${i * 2};`,
).join("\n");

assertClientImport({ importer, options, source: "../lib/format.ts" });
await assertClientModule({ code: moduleCode, id: "/app/lib/module.ts" });

group("client boundary check", () => {
  bench("relative import from a page", () => {
    assertClientImport({ importer, options, source: "../lib/format.ts" });
  });
  bench("bare package import", () => {
    assertClientImport({ importer, options, source: "preact" });
  });
  bench("framework client import", () => {
    assertClientImport({ importer, options, source: "@kamski-js/frontend/client" });
  });
  bench("environment-reference scan of a 200-line module", async () =>
    assertClientModule({ code: moduleCode, id: "/app/lib/module.ts" }));
});

await run();

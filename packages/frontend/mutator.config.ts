import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, through scripts/run-mutator.ts
// So the raw kill rate and accepted counts are recorded in mutator.record.json.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.

export default defineConfig({
  concurrency: 4,
  include: [
    "src/client/api-url.ts",
    "src/client/csrf-cookie.ts",
    "src/client/route-table.ts",
    "src/escape.ts",
    "src/render/markdown.ts",
    "src/routing/csp.ts",
    "src/routing/page-cache.ts",
    "src/routing/router.ts",
    "src/routing/route-pattern.ts",
    "src/routing/security-headers.ts",
    "src/serializer-decode.ts",
    "src/serializer-format.ts",
    "src/serializer.ts",
    "src/server/static-cache.ts",
    "src/server/static-files.ts",
  ],
});

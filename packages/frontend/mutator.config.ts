import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, through scripts/run-mutator.ts
// So the raw kill rate and accepted counts are recorded in mutator.record.json.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.
// Subsumed, hang-prone, and non-minimal relational mutants are skipped, and the
// expensive packages cap mutants per line, so a full run stays within one to
// two hours. Capped mutants stay Pending and are recorded as such in
// mutator.record.json; the score covers executed mutants only.

export default defineConfig({
  concurrency: 4,
  minimalRelational: true,
  mutantsPerLine: 2,
  skipHangs: true,
  skipSubsumed: true,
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

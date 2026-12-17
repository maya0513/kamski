import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, through scripts/run-mutator.ts
// So the raw kill rate and accepted counts are recorded in mutator.record.json.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.

export default defineConfig({
  concurrency: 4,
  include: [
    "src/auth-state-store-kv.ts",
    "src/auth-state-store.ts",
    "src/d1-migration.ts",
    "src/expiry-tracker.ts",
    "src/object-store-file.ts",
    "src/object-store-r2.ts",
    "src/object-store.ts",
    "src/page-cache-declaration.ts",
    "src/page-cache-store-d1.ts",
    "src/page-cache-store-kv.ts",
    "src/page-cache-store-sqlite.ts",
    "src/page-cache-store.ts",
    "src/rate-limit-store-d1.ts",
    "src/rate-limit-store-sqlite.ts",
    "src/rate-limit-store.ts",
    "src/rate-limit-window.ts",
    "src/schema-version.ts",
    "src/session-store-d1.ts",
    "src/session-store-sqlite.ts",
    "src/session-entry.ts",
    "src/session-store.ts",
    "src/sqlite-schema.ts",
    "src/tag-generations.ts",
  ],
});

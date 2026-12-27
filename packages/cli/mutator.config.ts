import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, through scripts/run-mutator.ts
// So the raw kill rate and accepted counts are recorded in mutator.record.json.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.

export default defineConfig({
  concurrency: 4,
  critical: [
    "src/build/client-boundary.ts",
    "src/build/client-module-check.ts",
    "src/build/endpoint-orphans.ts",
    "src/build/parse-module.ts",
  ],
  fullDryRun: true,
  include: [
    "src/build/ast-node.ts",
    "src/build/client-boundary.ts",
    "src/build/client-module-check.ts",
    "src/build/endpoint-orphans.ts",
    "src/build/image-transformer-hash.ts",
    "src/build/image-transformer.ts",
    "src/build/parse-module.ts",
  ],
  vitestConfig: "vitest.mutator.config.ts",
  weakMutation: false,
});

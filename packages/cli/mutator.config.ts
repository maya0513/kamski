import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.

export default defineConfig({
  concurrency: 4,
  include: ["src/build/client-boundary.ts", "src/build/client-module-check.ts"],
  vitestConfig: "vitest.mutator.config.ts",
});

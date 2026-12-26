import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, through scripts/run-mutator.ts
// So the raw kill rate and accepted counts are recorded in mutator.record.json.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.

export default defineConfig({
  concurrency: 4,
  include: [
    "src/build/openapi-access.ts",
    "src/build/openapi-decorations.ts",
    "src/build/openapi-schema.ts",
    "src/build/openapi.ts",
    "src/endpoints/**/*.ts",
    "src/pagination.ts",
    "src/routing/**/*.ts",
    "src/socket.ts",
    "src/sse.ts",
  ],
});

import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, in diff scope by
// default. The standing scope is code that can fail silently while returning
// a plausible wrong answer. Concurrency stays at 4 to avoid load-contaminated
// verdicts.

export default defineConfig({
  concurrency: 4,
  include: [
    "src/assert.ts",
    "src/bindings.ts",
    "src/body-field-shape.ts",
    "src/client-ip.ts",
    "src/cron.ts",
    "src/env-declaration.ts",
    "src/hooks.ts",
    "src/http-token.ts",
    "src/observability.ts",
    "src/outputs.ts",
    "src/queued-cookies.ts",
    "src/record.ts",
    "src/relative-path.ts",
    "src/routing/**/*.ts",
  ],
});

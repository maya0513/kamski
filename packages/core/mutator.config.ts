import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, through scripts/run-mutator.ts
// So the raw kill rate and accepted counts are recorded in mutator.record.json.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.

export default defineConfig({
  concurrency: 4,
  include: [
    "src/assert.ts",
    "src/bindings.ts",
    "src/body-field-shape.ts",
    "src/client-ip.ts",
    "src/cron.ts",
    "src/csv.ts",
    "src/endpoint-idempotency-store.ts",
    "src/env-declaration.ts",
    "src/error.ts",
    "src/hooks.ts",
    "src/http-token.ts",
    "src/job-claim.ts",
    "src/job-dedupe.ts",
    "src/job-payload.ts",
    "src/job-transitions.ts",
    "src/observability.ts",
    "src/order-log.ts",
    "src/origin.ts",
    "src/outputs.ts",
    "src/pagination.ts",
    "src/queued-cookies.ts",
    "src/record.ts",
    "src/request-registry.ts",
    "src/relative-path.ts",
    "src/store-scope.ts",
    "src/routing/**/*.ts",
  ],
});

import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, through scripts/run-mutator.ts
// So the raw kill rate and accepted counts are recorded in mutator.record.json.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.

export default defineConfig({
  concurrency: 4,
  include: [
    "src/auth-state.ts",
    "src/cbor.ts",
    "src/passkey.ts",
    "src/password-change-endpoints.ts",
    "src/password-hasher.ts",
    "src/password-reset-endpoints.ts",
    "src/rate-limit-options.ts",
    "src/session-cookies.ts",
    "src/session-requirements.ts",
    "src/session-sliding.ts",
    "src/session-version.ts",
    "src/session.ts",
  ],
});

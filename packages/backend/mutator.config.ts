import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, through scripts/run-mutator.ts, so the raw kill rate and accepted counts are recorded in mutator.record.json; the standing scope is code that can fail silently with a plausible wrong answer, concurrency stays at 4 to avoid load-contaminated verdicts, subsumed, hang-prone, and non-minimal relational mutants are skipped, and the expensive packages cap mutants per line so a full run stays within one to two hours, with capped mutants staying Pending and the score covering executed mutants only.

export default defineConfig({
  concurrency: 4,
  minimalRelational: true,
  mutantsPerLine: 2,
  skipHangs: true,
  skipSubsumed: true,
  include: [
    "src/endpoints/**/*.ts",
    "src/pagination.ts",
    "src/routing/**/*.ts",
    "src/socket.ts",
    "src/sse.ts",
  ],
});

import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, in diff scope by
// default. The standing scope is code that can fail silently while returning
// a plausible wrong answer. Concurrency stays at 4 to avoid load-contaminated
// verdicts.

export default defineConfig({
  concurrency: 4,
  include: ["src/access.ts", "src/declare.ts", "src/search.ts"],
});

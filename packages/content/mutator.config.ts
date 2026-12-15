import { defineConfig } from "@mizchi/mutator";

export default defineConfig({
  concurrency: 4,
  include: ["src/access.ts", "src/declare.ts"],
});

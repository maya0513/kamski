import { defineConfig } from "@mizchi/mutator";

export default defineConfig({
  concurrency: 4,
  include: ["src/codecs.ts", "src/index.ts"],
});

import { defineConfig } from "@mizchi/mutator";

export default defineConfig({
  concurrency: 4,
  include: ["src/config.ts", "src/message.ts"],
});

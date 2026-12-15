import { defineConfig } from "@mizchi/mutator";

export default defineConfig({
  concurrency: 4,
  include: ["src/session.ts", "src/session-cookies.ts", "src/session-sliding.ts"],
});

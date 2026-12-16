import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    include: [
      "test/client-boundary-env.test.ts",
      "test/client-boundary.test.ts",
      "test/client-module-check.test.ts",
      "test/mutation-boundary-edges.test.ts",
      "test/mutation-spa-boundary.test.ts",
    ],
    isolate: true,
  },
});

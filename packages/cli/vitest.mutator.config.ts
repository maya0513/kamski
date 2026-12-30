import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    globalSetup: ["./src/global.test-setup.ts"],
    include: [
      "src/client-boundary-env.test.ts",
      "src/client-boundary.test.ts",
      "src/client-module-check.test.ts",
      "src/endpoint-orphans-limits.test.ts",
      "src/endpoint-orphans.test.ts",
      "src/env-bindings.test.ts",
      "src/image-transformer-hash-edges.test.ts",
      "src/image-transformer-hash.test.ts",
      "src/image-transformer.test.ts",
      "src/mutation-boundary-edges.test.ts",
      "src/mutation-cli-boundary-1.test.ts",
      "src/mutation-cli-boundary-2.test.ts",
      "src/mutation-cli-module.test.ts",
      "src/mutation-cli-orphans.test.ts",
      "src/mutation-endpoint-orphans.test.ts",
      "src/mutation-spa-boundary.test.ts",
      "src/mutation-timeout-reveal.test.ts",
      "src/parse-module.test.ts",
    ],
    isolate: true,
  },
});

import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, in diff scope by
// default. The standing scope is code that can fail silently while returning
// a plausible wrong answer. Concurrency stays at 4 to avoid load-contaminated
// verdicts.

export default defineConfig({
  concurrency: 4,
  include: [
    "src/build/check-client.ts",
    "src/build/client-boundary.ts",
    "src/build/client-entry-sources.ts",
    "src/build/client-module-check.ts",
    "src/build/content-collections.ts",
    "src/build/content-validate.ts",
    "src/build/generated-imports.ts",
    "src/build/generated-sources.ts",
    "src/build/headers-file.ts",
    "src/build/i18n-messages.ts",
    "src/build/image-pool.ts",
    "src/build/image-variants.ts",
    "src/build/og-sources.ts",
    "src/build/page-cache-source.ts",
    "src/build/plugin-outputs.ts",
    "src/build/posix-path.ts",
    "src/build/pwa-output.ts",
    "src/build/sitemap.ts",
    "src/build/workers-variants.ts",
    "src/build/yaml.ts",
    "src/dev/dev-module-rewrite.ts",
    "src/dev/dev-paths.ts",
    "src/dev/dev-watch.ts",
  ],
});

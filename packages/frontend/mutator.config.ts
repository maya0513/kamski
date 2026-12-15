import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.

export default defineConfig({
  concurrency: 4,
  include: [
    "src/client/api-url.ts",
    "src/client/csrf-cookie.ts",
    "src/client/form.ts",
    "src/client/navigation-dom.ts",
    "src/client/navigation.ts",
    "src/client/route-table.ts",
    "src/client/server-client.ts",
    "src/client/spa.ts",
    "src/config-helpers.ts",
    "src/escape.ts",
    "src/feed.ts",
    "src/pwa.ts",
    "src/render/frontmatter.ts",
    "src/render/markdown-sanitize.ts",
    "src/render/markdown.ts",
    "src/render/meta-head.ts",
    "src/routing/csp.ts",
    "src/routing/load.ts",
    "src/routing/manifest-pages.ts",
    "src/routing/navigation.ts",
    "src/routing/page-cache.ts",
    "src/routing/page-declaration.ts",
    "src/routing/page-head.ts",
    "src/routing/page-meta.ts",
    "src/routing/page-response.ts",
    "src/routing/page-validation.ts",
    "src/routing/router.ts",
    "src/routing/security-headers.ts",
    "src/serializer-decode.ts",
    "src/serializer-format.ts",
    "src/serializer.ts",
    "src/server/static-files.ts",
  ],
});

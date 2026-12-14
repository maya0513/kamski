import { bench, group, run } from "mitata";
import { matchClientRoute } from "../src/client/route-table.ts";
import { createRouter, matchPattern } from "../src/routing/router.ts";

const routes = [
  { pattern: "/", value: "home" },
  { pattern: "/about", value: "about" },
  ...Array.from({ length: 40 }, (_, i) => ({
    pattern: `/blog/post-${i}`,
    value: `post-${i}`,
  })),
  { pattern: "/blog/[slug]", value: "post" },
  { pattern: "/docs/[...path]", value: "docs" },
  { pattern: "/users/[id]/settings", value: "settings" },
];
const router = createRouter(routes);

function scaledRouter(count: number) {
  return createRouter([
    ...Array.from({ length: count }, (_, i) => ({
      pattern: `/section-${String(i).padStart(5, "0")}/page`,
      value: `page-${i}`,
    })),
    { pattern: "/section-99999/[slug]", value: "param" },
    { pattern: "/docs/[...path]", value: "docs" },
  ]);
}
const router500 = scaledRouter(500);
const router5000 = scaledRouter(5000);

group("router", () => {
  bench("matchPattern static", () => matchPattern("/about", "/about"));
  bench("matchPattern param", () => matchPattern("/blog/[slug]", "/blog/hello"));
  bench("matchPattern rest", () => matchPattern("/docs/[...path]", "/docs/a/b/c"));
  bench("router.match static (45 routes)", () => router.match("/blog/post-39"));
  bench("router.match param (45 routes)", () => router.match("/blog/hello"));
  bench("router.match miss (45 routes)", () => router.match("/nope/nothing"));
  bench("router.match rest (45 routes)", () => router.match("/docs/a/b/c"));
  bench("router.match malformed % (miss)", () => router.match("/%zz"));
  bench("router.match last static (502 routes)", () => router500.match("/section-00499/page"));
  bench("router.match miss (502 routes)", () => router500.match("/nope/nothing"));
  bench("router.match last static (5002 routes)", () => router5000.match("/section-04999/page"));
  bench("router.match param after statics (5002 routes)", () =>
    router5000.match("/section-99999/hello"));
  bench("router.match miss (5002 routes)", () => router5000.match("/nope/nothing"));
});

const clientRoutes = [
  { layout: "/", navigation: "client" as const, pattern: "/", render: "static" as const },
  ...Array.from({ length: 22 }, (_, i) => ({
    layout: "/app",
    navigation: "spa" as const,
    pattern: `/app/section${i}/[id]`,
    render: "client" as const,
    src: `/assets/pages/section${i}.js`,
  })),
  ...Array.from({ length: 22 }, (_, i) => ({
    layout: "/app",
    navigation: "spa" as const,
    pattern: `/app/section${i}/new`,
    render: "client" as const,
    src: `/assets/pages/section${i}-new.js`,
  })),
  {
    layout: "/app",
    navigation: "spa" as const,
    pattern: "/app/[...rest]",
    render: "client" as const,
    src: "/assets/pages/rest.js",
  },
  { layout: "/", navigation: "document" as const, pattern: "/about", render: "server" as const },
];
const clientI18n = {
  defaultLocale: "en",
  locales: ["en", "ja"],
  prefixDefaultLocale: false,
};

group("client route table", () => {
  bench("matchClientRoute param (47 routes)", () =>
    matchClientRoute(clientRoutes, "/app/section21/42", { i18n: undefined, lang: "en" }));
  bench("matchClientRoute static (47 routes)", () =>
    matchClientRoute(clientRoutes, "/about", { i18n: undefined, lang: "en" }));
  bench("matchClientRoute miss (47 routes)", () =>
    matchClientRoute(clientRoutes, "/missing/deep/path", { i18n: undefined, lang: "en" }));
  bench("matchClientRoute i18n param (47 routes)", () =>
    matchClientRoute(clientRoutes, "/ja/app/section21/42", { i18n: clientI18n, lang: "en" }));
});

await run();

import { bench, group, run } from "mitata";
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

group("router", () => {
  bench("matchPattern static", () => matchPattern("/about", "/about"));
  bench("matchPattern param", () => matchPattern("/blog/[slug]", "/blog/hello"));
  bench("matchPattern rest", () => matchPattern("/docs/[...path]", "/docs/a/b/c"));
  bench("router.match static (45 routes)", () => router.match("/blog/post-39"));
  bench("router.match param (45 routes)", () => router.match("/blog/hello"));
  bench("router.match miss (45 routes)", () => router.match("/nope/nothing"));
  // 全体照合（rest を含む）と、壊れた % エンコーディングの素通し
  // （照合規則の統一で入った経路）は第3回チューニングで追加。
  bench("router.match rest (45 routes)", () => router.match("/docs/a/b/c"));
  bench("router.match malformed % (miss)", () => router.match("/%zz"));
});

await run();

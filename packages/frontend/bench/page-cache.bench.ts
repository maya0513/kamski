import { bench, group, run } from "mitata";
import { PageCache, cacheKeyFor, requestMayUseCache } from "../src/routing/page-cache.ts";

const cache = new PageCache<string>();
const key = cacheKeyFor("/blog/[slug]", "/blog/hello");
cache.set(key, "<html>cached</html>", { now: 1000, tags: ["blog"], ttlMs: 60_000 });

const plainRequest = new Request("http://localhost/blog/hello");
const cookieRequest = new Request("http://localhost/blog/hello", {
  headers: { cookie: "kamski_session=abc" },
});

group("page-cache", () => {
  bench("PageCache.get hit", () => {
    cache.get(key, 2000);
  });
  bench("PageCache.get miss (unknown key)", () => {
    cache.get("nope", 2000);
  });
  bench("requestMayUseCache (no auth headers)", () => {
    requestMayUseCache(plainRequest);
  });
  bench("requestMayUseCache (cookie present)", () => {
    requestMayUseCache(cookieRequest);
  });
});

await run();

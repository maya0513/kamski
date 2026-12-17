import { bench, group, run } from "mitata";
import { createPageCache } from "@kamski-js/stores/internal";
import { cacheKeyFor, requestMayUseCache } from "../src/routing/page-cache.ts";
import type { NormalizedPageCache } from "../src/routing/load.ts";

const noVary: NormalizedPageCache = { tags: [], ttlMs: 60_000, varyHeaders: [], varyQuery: [] };
const varyDeclaration: NormalizedPageCache = {
  tags: [],
  ttlMs: 60_000,
  varyHeaders: ["accept-language"],
  varyQuery: ["q", "page"],
};
const headerOnlyDeclaration: NormalizedPageCache = {
  tags: [],
  ttlMs: 60_000,
  varyHeaders: ["accept-language"],
  varyQuery: [],
};

const cache = createPageCache<string>();
const plainRequest = new Request("http://localhost/blog/hello");
const key = cacheKeyFor("gen\n/blog/[slug]\n/blog/hello", plainRequest, noVary);
cache.set(key, "<html>cached</html>", { now: 1000, tags: ["blog"], ttlMs: 60_000 });

const cookieRequest = new Request("http://localhost/blog/hello", {
  headers: { cookie: "kamski_session=abc" },
});
const varyRequest = new Request("http://localhost/search?q=cat&page=2&utm_source=x", {
  headers: { "accept-language": "ja" },
});

group("page-cache", () => {
  bench("PageCache.get hit", () => {
    cache.get(key, 2000);
  });
  bench("PageCache.get miss (unknown key)", () => {
    cache.get("nope", 2000);
  });
  bench("requestMayUseCache (no auth headers)", () => {
    requestMayUseCache(plainRequest, noVary);
  });
  bench("requestMayUseCache (cookie present)", () => {
    requestMayUseCache(cookieRequest, noVary);
  });
  bench("cacheKeyFor (no vary)", () => {
    cacheKeyFor("gen\n/blog/[slug]\n/blog/hello", plainRequest, noVary);
  });
  bench("cacheKeyFor (vary query and headers)", () => {
    cacheKeyFor("gen\n/search\n/search", varyRequest, varyDeclaration);
  });
  bench("cacheKeyFor (vary headers only)", () => {
    cacheKeyFor("gen\n/search\n/search", varyRequest, headerOnlyDeclaration);
  });
});

await run();

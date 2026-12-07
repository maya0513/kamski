import { bench, group, run } from "mitata";
import { PageCache, cacheKeyFor, requestMayUseCache } from "../src/routing/page-cache.ts";

/**
 * ページキャッシュのベンチ（第2回チューニングで追加）：
 * load ページの明示キャッシュは、ヒット時に「キー生成→Map 引き→
 * TTL 確認」だけで load と描画を丸ごと省くのが目的であり、その
 * 引き当て自体の安さと、安全側の規則（認証ヘッダの確認）の
 * 費用を見る。
 */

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

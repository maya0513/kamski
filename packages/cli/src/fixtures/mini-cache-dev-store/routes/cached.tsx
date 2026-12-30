import { defineCacheTag, definePage } from "@kamski-js/frontend";

export const page = definePage({
render: "server",
cache: { tags: [defineCacheTag("numbers")], ttlSeconds: 60 },
load() {
  const holder = globalThis as { kamskiDevCacheLoads?: number };
  holder.kamskiDevCacheLoads = (holder.kamskiDevCacheLoads ?? 0) + 1;
  return { n: holder.kamskiDevCacheLoads };
},
});

export default function Cached(props: { n: number }) {
  return <p>cached count {props.n}</p>;
}

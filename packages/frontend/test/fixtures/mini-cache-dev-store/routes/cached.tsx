export const mode = "ssr";

export const cache = { tags: ["numbers"], ttlSeconds: 60 };

export function load() {
  const holder = globalThis as { kamskiDevCacheLoads?: number };
  holder.kamskiDevCacheLoads = (holder.kamskiDevCacheLoads ?? 0) + 1;
  return { n: holder.kamskiDevCacheLoads };
}

export default function Cached(props: { n: number }) {
  return <p>cached count {props.n}</p>;
}

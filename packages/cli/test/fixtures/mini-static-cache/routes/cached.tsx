import { definePage } from "@kamski-js/frontend";

export const page = definePage({
cache: { ttlSeconds: 60 },
});

export default function Cached() {
  return <p>cached</p>;
}

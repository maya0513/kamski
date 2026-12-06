import { notFound } from "@kamski-js/frontend";

export function load() {
  return notFound();
}

export default function Hidden() {
  return <p>hidden page</p>;
}

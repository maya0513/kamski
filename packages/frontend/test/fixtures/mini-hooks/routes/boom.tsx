import { definePage } from "@kamski-js/frontend";

export const page = definePage({
mode: "ssr",
load(): never {
  throw new Error("boom load failed");
},
});

export default function Boom() {
  return <p>boom</p>;
}

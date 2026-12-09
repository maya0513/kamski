export const mode = "ssr";

export function load(): never {
  throw new Error("boom load failed");
}

export default function Boom() {
  return <p>boom</p>;
}

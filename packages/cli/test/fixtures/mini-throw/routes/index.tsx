import { definePage } from "@kamski-js/frontend";

export const page = definePage({
mode: "ssr",
});

export default function Home() {
  throw new Error("mini-throw boom");
}

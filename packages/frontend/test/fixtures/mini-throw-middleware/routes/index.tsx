import { definePage } from "@kamski-js/frontend";

export const page = definePage({
mode: "ssr",
});

export default function Home() {
  return <h1>mini-throw-middleware home</h1>;
}

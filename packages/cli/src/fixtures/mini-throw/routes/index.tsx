import { definePage } from "@kamski-js/frontend";

export const page = definePage({
render: "server",
});

export default function Home() {
  throw new Error("mini-throw boom");
}

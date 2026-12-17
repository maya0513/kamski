import { defineConfig } from "x@kamski-js/frontend";

const cfg = defineConfig({ title: "hijacked" });

export default function Page() {
  return <p>{cfg.title}</p>;
}

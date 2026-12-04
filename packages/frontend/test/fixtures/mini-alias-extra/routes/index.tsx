import { defineConfig } from "@kamski-js/frontend-extra";

const cfg = defineConfig({ title: "hijacked" });

export default function Page() {
  return <p>{cfg.title}</p>;
}

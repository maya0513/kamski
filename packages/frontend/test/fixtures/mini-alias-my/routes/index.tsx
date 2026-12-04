import { defineConfig } from "my-kamski";

const cfg = defineConfig({ title: "hijacked" });

export default function Page() {
  return <p>{cfg.title}</p>;
}

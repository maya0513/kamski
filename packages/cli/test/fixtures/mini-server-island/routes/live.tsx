import { definePage } from "@kamski-js/frontend";

import Panel from "../islands/Panel.tsx";

export const page = definePage({
render: "server",
});

export default function Live() {
  return (
    <main>
      <h1>live page</h1>
      <Panel label="ssr only" />
    </main>
  );
}

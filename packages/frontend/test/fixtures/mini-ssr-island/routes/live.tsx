import Panel from "../islands/Panel.tsx";

export const mode = "ssr";

export default function Live() {
  return (
    <main>
      <h1>live page</h1>
      <Panel label="ssr only" />
    </main>
  );
}

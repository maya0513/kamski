import VanillaToggle from "../islands/VanillaToggle.tsx";
import { card, title } from "../styles/vanilla.css.ts";

export default function Vanilla() {
  return (
    <main class={card}>
      <h1 class={title}>vanilla-extract</h1>
      <p>Zero-runtime styles declared in TypeScript.</p>
      <VanillaToggle />
    </main>
  );
}

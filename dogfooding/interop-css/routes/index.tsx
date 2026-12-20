import Counter from "../islands/Counter.tsx";
import styles from "./home.module.css";

export default function Home() {
  return (
    <main class={styles.card}>
      <h1 class={styles.title}>CSS Modules and native CSS</h1>
      <p>Scoped classes from a CSS module, layout from a plain stylesheet.</p>
      <Counter />
    </main>
  );
}

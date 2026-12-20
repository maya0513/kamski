import * as stylex from "@stylexjs/stylex";
import StylexToggle from "../islands/StylexToggle.tsx";

const styles = stylex.create({
  card: {
    borderColor: "rgb(131, 142, 153)",
    borderStyle: "solid",
    borderWidth: 1,
    padding: "1rem",
  },
  title: {
    color: "rgb(131, 142, 153)",
  },
});

export default function Stylex() {
  return (
    <main {...stylex.props(styles.card)}>
      <h1 {...stylex.props(styles.title)}>StyleX</h1>
      <p>Atomic classes compiled from style objects.</p>
      <StylexToggle />
    </main>
  );
}

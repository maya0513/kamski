import Counter from "../islands/Counter.tsx";
import StaticNote from "../islands/StaticNote.tsx";

export default function Home() {
  return (
    <main>
      <h1>none island home</h1>
      <Counter initial={2} />
      <StaticNote note="printed note" />
    </main>
  );
}

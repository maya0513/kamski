import Counter from "../islands/Counter.tsx";

export default function Home() {
  return (
    <main>
      <h1>kamski basic example</h1>
      <p>This page ships one island; everything else is static HTML.</p>
      <Counter
        initial={5}
        since={new Date("2026-11-26T00:00:00.000Z")}
        tags={new Map([["stack", "preact + signals"]])}
      />
    </main>
  );
}
